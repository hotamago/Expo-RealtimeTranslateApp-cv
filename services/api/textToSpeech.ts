import * as FileSystem from "expo-file-system";
import {
  Audio,
  AVPlaybackStatus,
} from "expo-av";
import {
  API_CONFIG,
  TEXT_TO_SPEECH_OPTIONS,
  LIST_CHAR_SPLIT_SENTENCE_SPEAK_ACC,
} from "@/constants/TranslationConfig";
import * as Crypto from 'expo-crypto';

// --- Helper Functions ---

// Helper function to find the first occurrence of multiple characters in a string
function findFirstIndexMultiple(str: string, chars: string[]): number {
  let firstIndex = -1;
  for (const char of chars) {
    const index = str.indexOf(char);
    if (index !== -1) {
      if (firstIndex === -1 || index < firstIndex) {
        firstIndex = index;
      }
    }
  }
  return firstIndex;
}

// Type for items stored in the audio queue and content map
// Stores file location and original text, sound loaded on demand
interface AudioItem {
  fileUri: string;
  text: string; // Store original text for reference/logging
}

// Type for the currently playing sound object
interface CurrentSound {
    sound: Audio.Sound;
    fileUri: string;
    text: string;
}

class TextToSpeechService {
  private isSpeaking: boolean = false;
  private audioQueue: AudioItem[] = []; // Queue holds items with file URIs
  private currentSoundObject: CurrentSound | null = null; // Holds the currently loaded/playing sound
  private isConfigured: boolean = false;
  private contentMap: Map<string, AudioItem[]> = new Map(); // Map to store content ID -> audio items

  constructor() {
    this.playQueue = this.playQueue.bind(this);
    this._onPlaybackStatusUpdate = this._onPlaybackStatusUpdate.bind(this);
  }

  // Configure global audio settings
  public async _configureAudio(): Promise<void> {
    if (this.isConfigured) return; // Already configured
    this.isConfigured = true;
    try {
      console.log("Configuring Audio session...");
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true, // Allow background playback
        shouldDuckAndroid: true, // Duck other audio if needed
        playThroughEarpieceAndroid: false, // Usually want speaker, not earpiece for TTS
      });
      console.log("Audio session configured successfully for background playback.");
    } catch (error) {
      console.error("Failed to configure audio session:", error);
    }
  }

  /**
   * Stops current playback, clears the queue, clears the content map,
   * and cleans up all associated audio files.
   */
  async reset(): Promise<void> {
    console.log("Resetting TextToSpeechService...");
    await this.stop(); // Stop current playback and clear queue (doesn't delete files)

    // Clean up all files stored in the content map
    console.log(`Clearing content map with ${this.contentMap.size} entries and deleting files...`);
    const cleanupPromises: Promise<void>[] = [];
    this.contentMap.forEach((items) => {
      items.forEach((item) => {
        // Use the dedicated file cleanup helper
        cleanupPromises.push(this._cleanupAudioItemFile(item));
      });
    });

    await Promise.all(cleanupPromises).catch((e) =>
      console.error("Error during content map file cleanup:", e)
    );

    this.contentMap.clear(); // Clear the map
    console.log("TextToSpeechService reset complete.");
  }

  /**
   * Processes text, fetches TTS audio for each sentence/clause concurrently,
   * saves audio to files, stores the file URIs under a unique ID in the correct order,
   * and returns the ID.
   * @param text The full text content to process.
   * @param base_language The language code for TTS.
   * @returns The unique ID associated with the processed content, or null if processing fails.
   */
  async addContent(text: string, base_language: string): Promise<string | null> {
    if (!text || text.trim() === "") {
      console.warn("TTS Service: addContent called with empty text.");
      return null;
    }

    await this._configureAudio(); // Ensure audio is configured before processing

    const contentId = Crypto.randomUUID(); // Generate a unique ID
    console.log(`TTS Service: Processing content with new ID: ${contentId}`);
    const apiPromises: Promise<AudioItem | null>[] = []; // Store promises for concurrent execution
    let currentSearchStartIndex = 0;
    const fullText = text; // Use a local variable for clarity

    // --- Start processing chunks and initiating API calls ---
    try {
      while (currentSearchStartIndex < fullText.length) {
        const remainingText = fullText.substring(currentSearchStartIndex);
        const boundaryIndexInRemaining = findFirstIndexMultiple(
          remainingText,
          LIST_CHAR_SPLIT_SENTENCE_SPEAK_ACC
        );

        let chunkToSend: string;
        let consumedLength: number;

        if (boundaryIndexInRemaining !== -1) {
          // Found a boundary
          const boundaryEndPos = boundaryIndexInRemaining + 1;
          chunkToSend = remainingText.substring(0, boundaryEndPos).trim();
          consumedLength = boundaryEndPos;
        } else {
          // No more boundaries, process the rest of the text
          chunkToSend = remainingText.trim();
          consumedLength = remainingText.length; // Consume the rest
        }

        if (chunkToSend) {
          console.log(
            `TTS Service [${contentId}]: Initiating API call for chunk: "${chunkToSend}"`
          );
          // Start the API call, store the promise. Do NOT await here.
          const promise = this._sendChunkToApi(chunkToSend, base_language);
          apiPromises.push(promise);
        }

        // Advance the search index
        currentSearchStartIndex += consumedLength;

        // Break if we processed the rest of the text in the 'else' block
        if (boundaryIndexInRemaining === -1) {
          break;
        }
      }
    } catch (error) {
        // Catch errors during chunking itself (synchronous part)
        console.error(`TTS Service: Error during text chunking for ID ${contentId}:`, error);
        // No API calls were made or files generated yet in this specific error case.
        return null;
    }

    // --- Wait for all API calls to complete and process results ---
    let results: (AudioItem | null)[] = [];
    try {
        if (apiPromises.length === 0) {
            console.warn(`TTS Service [${contentId}]: No text chunks found to process.`);
            return null;
        }

        console.log(`TTS Service [${contentId}]: Waiting for ${apiPromises.length} API call(s) to complete...`);
        results = await Promise.all(apiPromises); // Wait for all concurrent calls
        console.log(`TTS Service [${contentId}]: All API calls finished.`);

        // Filter successful results (AudioItems). The order is preserved by Promise.all.
        const generatedAudioItems = results.filter((item): item is AudioItem => item !== null);

        if (generatedAudioItems.length > 0) {
            this.contentMap.set(contentId, generatedAudioItems);
            console.log(
              `TTS Service: Stored ${generatedAudioItems.length} audio file references (in order) for ID: ${contentId}`
            );
            // Log if some failed
            const failedCount = apiPromises.length - generatedAudioItems.length;
            if (failedCount > 0) {
                console.warn(`TTS Service [${contentId}]: ${failedCount} chunk(s) failed to generate audio.`);
            }
            return contentId; // Return the ID for successful processing
        } else {
            console.warn(
              `TTS Service: No audio items were successfully generated for the provided text (ID: ${contentId}). All API calls may have failed.`
            );
            // Cleanup of failed attempts happened within _sendChunkToApi. No files to clean up here.
            return null; // Return null if no audio could be generated
        }

    } catch (error) {
        // This catch block handles errors if Promise.all itself rejects
        // or errors occur *after* Promise.all but before returning successfully.
        console.error(`TTS Service: Error processing API results or storing content for ID ${contentId}:`, error);

        // Attempt to clean up any files that *were* successfully created (present in 'results') before the error occurred.
        console.log(`TTS Service: Attempting cleanup of potentially orphaned files for ID ${contentId} due to error.`);
        const cleanupPromises: Promise<void>[] = [];
        // Check 'results' array which contains the outcome of each promise before the error.
        results.forEach(item => {
            if (item) { // If it's a successfully created AudioItem (not null)
                cleanupPromises.push(this._cleanupAudioItemFile(item));
            }
        });

        await Promise.all(cleanupPromises).catch(e => console.error(`TTS Service [${contentId}]: Error during error-path file cleanup:`, e));

        return null; // Indicate overall failure
    }
  }

  /**
   * Removes the content associated with the given ID and cleans up associated audio files.
   * @param id The unique ID of the content to remove.
   */
  async removeContent(id: string): Promise<void> {
    const itemsToRemove = this.contentMap.get(id);
    if (itemsToRemove) {
      console.log(`TTS Service: Removing content and files for ID: ${id}`);
      const cleanupPromises = itemsToRemove.map((item) =>
        this._cleanupAudioItemFile(item)
      );
      this.contentMap.delete(id); // Remove from map
      await Promise.all(cleanupPromises).catch((e) =>
        console.error(`Error during file cleanup for content ID ${id}:`, e)
      );
      console.log(`TTS Service: Content and files removed for ID: ${id}`);
    } else {
      console.warn(`TTS Service: removeContent called with unknown ID: ${id}`);
    }
  }

  /**
   * Stops current playback, clears the queue, then queues the audio items
   * associated with the given content ID and starts playback.
   * @param id The unique ID of the content to speak.
   */
  async speak(id: string): Promise<void> {
    const itemsToSpeak = this.contentMap.get(id);

    if (!itemsToSpeak || itemsToSpeak.length === 0) {
      console.warn(`TTS Service: No audio content found for ID: ${id}. Cannot speak.`);
      return;
    }

    console.log(`TTS Service: Speak request received for ID: ${id}`);
    await this.stop(); // Stop any current playback and clear the queue

    this.audioQueue.push(...itemsToSpeak);
    console.log(`TTS Service: Queued ${itemsToSpeak.length} audio segments for ID: ${id}`);

    this.playQueue(); // Start playing the newly added items
  }

  /**
   * Internal async helper to dispatch chunk processing, save the file,
   * and return the AudioItem (fileUri + text). Returns null if audio generation fails.
   * Handles its own file cleanup on failure.
   */
  private async _sendChunkToApi(
    chunk: string,
    language: string
  ): Promise<AudioItem | null> {
    try {
      if (TEXT_TO_SPEECH_OPTIONS.debug) {
        await this.speakWithDeviceApi(chunk, language);
        console.warn("TTS Service: Debug mode used, no audio file generated or queued.");
        return null;
      } else {
        return await this.speakWithCloudApi(chunk, language);
      }
    } catch (error) {
      console.error(`Error processing TTS chunk "${chunk}":`, error);
      return null;
    }
  }

  /**
   * MOCK: Simulates device TTS. (Does not produce playable audio for the queue)
   */
  private async speakWithDeviceApi(
    text: string,
    language: string
  ): Promise<void> {
    console.log(
      `[DEBUG] Simulating Device TTS for: "${text}" in language: ${language}`
    );
    await new Promise(resolve => setTimeout(resolve, Math.min(text.length * 50, 1500) + 100));
    console.log(
      `[DEBUG] Mock TTS finished for: "${text}". (Not queuing/playing)`
    );
  }

  /**
   * Calls cloud API, saves result to temp file.
   * Returns the AudioItem ({ fileUri, text }) on success, null on failure.
   * Cleans up the temp file if an error occurs during this process.
   */
  private async speakWithCloudApi(
    text: string,
    language: string
  ): Promise<AudioItem | null> {
    const endpoint = API_CONFIG.tts.endpoint;
    const payload = { text: text, base_language: language };

    console.log(`TTS Service: Calling Cloud API for chunk: "${text}"`, payload);
    let tempFileUri = "";

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(
          `TTS API HTTP Error! Status: ${response.status}, Body: ${errorBody}`
        );
      }

      const result = await response.json();

      if (result.status === "success" && result.data?.audio) {
        const base64Audio = result.data.audio;
        console.log(
          `TTS Service: Received audio data for chunk: "${text}" (length: ${base64Audio.length})`
        );

        const dir = FileSystem.cacheDirectory + 'ttsAudio/';
        await FileSystem.makeDirectoryAsync(dir, { intermediates: true });

        tempFileUri = `${dir}tts-${Date.now()}-${Math.random()
          .toString(36)
          .substring(2, 8)}.mp3`;

        console.log(
          `TTS Service: Writing audio to temporary file: ${tempFileUri}`
        );
        await FileSystem.writeAsStringAsync(tempFileUri, base64Audio, {
          encoding: FileSystem.EncodingType.Base64,
        });

        const audioItem: AudioItem = { fileUri: tempFileUri, text: text };
        console.log(`TTS Service: Successfully saved audio file reference for chunk: "${text}"`);
        return audioItem;

      } else {
        throw new Error(
          `TTS API Error: ${
            result.message || result.error || "Invalid response format"
          }`
        );
      }
    } catch (error) {
      console.error(`Error in speakWithCloudApi for chunk "${text}":`, error);
      if (tempFileUri) {
          console.log(`Attempting cleanup of failed file: ${tempFileUri}`);
          await FileSystem.deleteAsync(tempFileUri, { idempotent: true }).catch(
              (e) => console.error("Error cleaning up failed file:", e)
          );
      }
      return null;
    }
  }

  /**
   * Manages the playback queue. Loads and plays sounds one by one.
   */
  private async playQueue(): Promise<void> {
    if (this.isSpeaking || this.audioQueue.length === 0) {
      if (this.audioQueue.length === 0 && !this.isSpeaking) {
          console.log("TTS Service: Playback queue finished.");
      }
      return;
    }

    this.isSpeaking = true;
    const nextItem = this.audioQueue.shift()!;

    console.log(
      `TTS Service: Attempting to load and play next audio segment: ${nextItem.fileUri} (Text: "${nextItem.text}")`
    );

    try {
      const { sound } = await Audio.Sound.createAsync(
        { uri: nextItem.fileUri },
        { shouldPlay: false },
        this._onPlaybackStatusUpdate
      );
      sound.setProgressUpdateIntervalAsync(200); // Update min every 200ms

      this.currentSoundObject = {
          sound: sound,
          fileUri: nextItem.fileUri,
          text: nextItem.text
      };

      console.log(`TTS Service: Sound loaded, starting playback: ${this.currentSoundObject.fileUri}`);
      await sound.playAsync();

    } catch (error) {
      console.error(
        `TTS Service: Error loading or playing sound from ${nextItem.fileUri}:`,
        error
      );
      this.isSpeaking = false;
      this.currentSoundObject = null;
      this.playQueue();
    }
  }

  /**
   * Callback for Expo AV playback status updates.
   */
  private async _onPlaybackStatusUpdate(
    status: AVPlaybackStatus
  ): Promise<void> {
    if (!this.currentSoundObject) {
        console.log("TTS Service: Playback status update received but currentSoundObject is null (likely stopped).");
        return;
    }

    const currentFileUri = this.currentSoundObject.fileUri;

    if (!status.isLoaded) {
      if (status.error) {
        console.error(`TTS Playback Error (isLoaded=false) for ${currentFileUri}: ${status.error}`);
        await this._cleanupCurrentSound();
        this.playQueue();
      } else {
        console.log(`TTS Service: Playback status update indicates sound ${currentFileUri} is no longer loaded (likely intended).`);
      }
      return;
    }

    if (status.didJustFinish) {
      console.log(
        `TTS Service: Audio segment finished: ${currentFileUri}`
      );
      await this._cleanupCurrentSound();
      this.playQueue();
    } else if (status.error) {
      console.error(`TTS Playback Error for ${currentFileUri}: ${status.error}`);
      await this._cleanupCurrentSound();
      this.playQueue();
    }
  }

  /**
   * Internal helper to unload the currently playing sound, remove listener,
   * and reset playback state. Does NOT delete the audio file.
   */
  private async _cleanupCurrentSound(): Promise<void> {
    if (!this.currentSoundObject) return;

    const soundToClean = this.currentSoundObject.sound;
    const fileUri = this.currentSoundObject.fileUri;
    console.log(`TTS Service: Cleaning up (unloading) current sound for: ${fileUri}`);

    const wasSpeaking = this.isSpeaking;
    this.currentSoundObject = null;
    this.isSpeaking = false;

    try {
      soundToClean.setOnPlaybackStatusUpdate(null);
      await soundToClean.unloadAsync();
      console.log(`TTS Service: Successfully unloaded sound for ${fileUri}`);
    } catch (e) {
      console.error(`TTS Service: Error unloading sound ${fileUri}:`, e);
    }
  }

  /**
   * Stops the currently playing audio and unloads it.
   * Clears the playback queue (references to files), but does NOT delete any audio files.
   */
  async stop(): Promise<void> {
    console.log("TTS Service: Stop requested.");

    if (this.audioQueue.length > 0) {
      console.log(
        `TTS Service: Clearing ${this.audioQueue.length} items from playback queue.`
      );
      this.audioQueue = [];
    } else {
        console.log("TTS Service: Playback queue is already empty.");
    }

    if (this.currentSoundObject) {
      console.log(
        `TTS Service: Stopping and unloading current sound: ${this.currentSoundObject.fileUri}`
      );
      try {
          await this.currentSoundObject.sound.stopAsync();
          console.log(`TTS Service: Sound stopped: ${this.currentSoundObject.fileUri}`);
      } catch (e) {
          console.error(`TTS Service: Error stopping sound ${this.currentSoundObject?.fileUri}:`, e);
      }
      await this._cleanupCurrentSound();
    } else {
        console.log("TTS Service: No sound currently playing.");
        this.isSpeaking = false;
    }

    console.log("TTS Service: Stop request processed.");
  }

  /**
   * Helper for cleaning up a single audio item's FILE.
   * Used by reset() and removeContent().
   */
  private async _cleanupAudioItemFile(item: AudioItem): Promise<void> {
    console.log(`TTS Service: Deleting audio file: ${item.fileUri}`);
    try {
      await FileSystem.deleteAsync(item.fileUri, { idempotent: true });
      console.log(`TTS Service: Successfully deleted ${item.fileUri}`);
    } catch (e) {
      console.error(`TTS Service: Error deleting file ${item.fileUri}:`, e);
    }
  }

  /**
   * Checks if the TTS service is currently playing audio.
   */
  isCurrentlySpeaking(): boolean {
    return this.isSpeaking && this.currentSoundObject !== null;
  }

  /**
   * Checks if the playback queue is empty and no sound is currently playing.
   */
  isPlaybackIdle(): boolean {
    return this.audioQueue.length === 0 && !this.isCurrentlySpeaking();
  }
}

export default TextToSpeechService;
