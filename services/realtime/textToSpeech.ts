import * as FileSystem from "expo-file-system";
import {
  Audio,
  AVPlaybackStatus,
  InterruptionModeIOS, // Import interruption modes
  InterruptionModeAndroid, // Import interruption modes
} from "expo-av";
import {
  API_CONFIG,
  TEXT_TO_SPEECH_OPTIONS,
  LIST_CHAR_SPLIT_SENTENCE_SPEAK,
  CheckTextEndWithPunctuation,
} from "@/constants/TranslationConfig";
import { Platform } from "react-native";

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

interface ChuckText {
  id: number; // Unique ID for the chunk
  text: string; // Text of the chunk
  language: string; // Language code for TTS (e.g., 'en', 'vi')
}

// Type for items stored in the audio queue
interface QueueItem {
  id: number; // Unique ID for the chunk
  sound: Audio.Sound | null; // Sound object for playback
  fileUri: string; // Store the file URI for deletion
}

class TextToSpeechService {
  private chucksBatchSize: number = 4; // Number of chunks to process in a batch

  private isSpeaking: boolean = false;
  private processedTextLength: number = 0;
  private audioQueue: QueueItem[] = [];
  private currentSoundObject: QueueItem | null = null;
  private isConfigured: boolean = false;

  private globalIdChucks: number = 0; // Global ID for chunks
  private currentChunkId: number = 0; // Current chunk ID for processing
  private numChucksProcessing: number = 0; // Number of chunks currently being processed
  private queueChunksWait: ChuckText[] = [];
  private chucksIdError: number[] = []; // Store IDs of chunks that failed to process

  constructor() {
    this.playQueue = this.playQueue.bind(this);
    this._onPlaybackStatusUpdate = this._onPlaybackStatusUpdate.bind(this);
  }

  // Configure global audio settings (same as before)
  public async _configureAudio(): Promise<void> {
    if (this.isConfigured) return; // Already configured
    this.isConfigured = true;
    try {
      console.log("Configuring Audio session...");
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: true, // Allow background playback
        shouldDuckAndroid: true, // Duck other audio if needed (though DoNotMix might override)
        playThroughEarpieceAndroid: true,
      });
      console.log(
        "Audio session configured successfully for background playback."
      );
    } catch (error) {
      console.error("Failed to configure audio session:", error);
    }
  }

  // Reset state (same as before)
  async reset(): Promise<void> {
    console.log("Resetting TextToSpeechService...");
    await this.stop();
    this.processedTextLength = 0;
    this.audioQueue = [];
    this.currentSoundObject = null;
    this.isSpeaking = false;
    this.globalIdChucks = 0;
    this.currentChunkId = 0;
    this.numChucksProcessing = 0;
    this.queueChunksWait = [];
    this.chucksIdError = []; // Reset error IDs
  }

  /**
   * Processes the full text, identifies new sentences/clauses ending in specified punctuation,
   * and queues them for speech. Waits for a boundary character before processing.
   * Ensures chunks are queued in order despite async API calls.
   * @param fullText The complete text received so far.
   * @param language The language code for TTS (e.g., 'en', 'vi').
   */
  speak(fullText: string, language: string): void {
    // Only process text beyond what's already been processed
    const unprocessedText = fullText.substring(this.processedTextLength);

    if (!unprocessedText || unprocessedText.trim() === "") {
      // No new text to analyze
      return;
    }

    console.log(`TTS Service: Analyzing new text: "${unprocessedText}"`);

    let currentSearchStartIndex = 0; // Start index within unprocessedText for the current search
    const chunksToProcess: ChuckText[] = []; // Store chunks in order
    let totalConsumedLength = 0; // Track consumed length within this call

    while (currentSearchStartIndex < unprocessedText.length) {
      // Search for the next boundary character in the *remaining* unprocessed text
      const remainingText = unprocessedText.substring(currentSearchStartIndex);
      const boundaryIndexInRemaining = findFirstIndexMultiple(
        remainingText,
        LIST_CHAR_SPLIT_SENTENCE_SPEAK
      );

      if (boundaryIndexInRemaining !== -1) {
        // Found a boundary character
        // Calculate the end position *relative to the start of unprocessedText*
        const boundaryEndPos =
          currentSearchStartIndex + boundaryIndexInRemaining + 1;

        // Extract the chunk (sentence/clause) from unprocessedText
        const chunkToSend = unprocessedText
          .substring(currentSearchStartIndex, boundaryEndPos)
          .trim();
        // Calculate how many characters were consumed from unprocessedText for this chunk
        const consumedLength = boundaryEndPos - currentSearchStartIndex;

        if (chunkToSend) {
          console.log(
            `TTS Service: Found boundary. Identified chunk: "${chunkToSend}"`
          );
          // Add chunk details to the list to be processed sequentially
          this.globalIdChucks += 1; // Increment global chunk ID
          chunksToProcess.push({
            id: this.globalIdChucks,
            text: chunkToSend,
            language: language,
          });

          // --- Synchronously update processed length ---
          // Advance the total processed length by the consumed amount
          totalConsumedLength += consumedLength;
        } else {
          // Consumed only whitespace between boundaries or at the start
          totalConsumedLength += consumedLength;
        }

        // Update the search start index for the next iteration
        currentSearchStartIndex = boundaryEndPos;
      } else {
        // No boundary found in the rest of the unprocessedText
        // Stop searching for this call. The remaining text will be analyzed
        // next time speak() is called with more text.
        console.log(
          `TTS Service: No further boundary found in "${remainingText}". Waiting for more text.`
        );
        break; // Exit the while loop
      }
    }

    // Update the global processed length *after* the loop finishes for this call
    this.processedTextLength += totalConsumedLength;

    // Process the identified chunks sequentially
    if (chunksToProcess.length > 0) {
      this._processChunksSequentially(chunksToProcess);
    }
  }

  /**
   * Processes an array of chunks sequentially, ensuring they are added to the
   * audio queue in the correct order.
   */
  private async _processChunksSequentially(chunks: ChuckText[]): Promise<void> {
    // Add to waiting queue if already processing the max number of chunks
    this.queueChunksWait.push(...chunks);
    // Sort the waiting queue by ID to maintain order
    this.queueChunksWait.sort((a, b) => a.id - b.id);

    if (this.numChucksProcessing >= this.chucksBatchSize) {
      console.log(
        `TTS Service: Already processing ${this.numChucksProcessing} chunks. Adding to waiting queue.`
      );
      return;
    }

    console.log(
      `TTS Service: Starting sequential processing for ${chunks.length} chunks.`
    );

    const chunksToProcess = this.queueChunksWait.splice(
      0,
      this.chucksBatchSize
    );

    for (const chunkData of chunksToProcess) {
      try {
        console.log(
          `TTS Service: Sequentially processing chunk: "${chunkData.text}"`
        );
        this.numChucksProcessing += 1; // Increment the number of chunks being processed
        this.sendChunkToApi(chunkData)
          .then((queueItem) => {
            if (queueItem) {
              this.audioQueue.push(queueItem); // Add to the queue
              // Sort the queue by ID to maintain order
              this.audioQueue.sort((a, b) => a.id - b.id);
              // Create a new sound object for the queue item
              console.log(
                `TTS Service: Chunk "${chunkData.text}" processed and queued.`
              );
              // Decrement the number of chunks being processed
              this.numChucksProcessing -= 1;
              // Check if we have more chunks to process
              if (this.queueChunksWait.length > 0) {
                this._processChunksSequentially(this.queueChunksWait);
              }
              // Start playback
              this.playQueue();
            }
          })
          .catch((error) => {
            this.chucksIdError.push(chunkData.id); // Store the ID of the chunk that failed
            console.error(
              `TTS Service: Error processing chunk "${chunkData.text}":`,
              error
            );
          });
      } catch (error) {
        this.chucksIdError.push(chunkData.id); // Store the ID of the chunk that failed
        // Error already logged in _sendChunkToApi or speakWithCloudApi
        console.error(
          `TTS Service: Error processing chunk "${chunkData.text}" in sequential loop. Skipping.`
        );
      }
    }

    console.log(`TTS Service: Finished sequential processing for the batch.`);
  }

  /**
   * Calls cloud API, saves result to temp file, creates Expo Audio object.
   * Returns the QueueItem or null on error.
   */
  private async sendChunkToApi(
    chunkData: ChuckText
  ): Promise<QueueItem | null> {
    // Modified return type
    const endpoint = API_CONFIG.tts.endpoint;
    const payload = { text: chunkData.text, base_language: chunkData.language };

    console.log(
      `TTS Service: Calling Cloud API for chunk: "${chunkData.text}"`,
      payload
    );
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
          `TTS Service: Received audio data for chunk: "${chunkData.text}" (length: ${base64Audio.length})`
        );

        const dir = FileSystem.cacheDirectory;
        if (!dir) throw new Error("Cache directory is not available.");
        tempFileUri = `${dir}tts-${Date.now()}-${Math.random()
          .toString(36)
          .substring(2, 8)}.mp3`;

        console.log(
          `TTS Service: Writing audio to temporary file: ${tempFileUri}`
        );
        await FileSystem.writeAsStringAsync(tempFileUri, base64Audio, {
          encoding: FileSystem.EncodingType.Base64,
        });

        const queueItem: QueueItem = {
          id: chunkData.id,
          sound: null, // Sound object will be created in playQueue()
          fileUri: tempFileUri,
        };
        console.log(
          `TTS Service: Sound loaded successfully for chunk: "${chunkData.text}". Returning QueueItem.`
        );
        return queueItem;
      } else {
        throw new Error(
          `TTS API Error: ${
            result.message || result.error || "Invalid response format"
          }`
        );
      }
    } catch (error) {
      console.error(
        `Error in speakWithCloudApi for chunk "${chunkData.text}":`,
        error
      );
      if (tempFileUri) {
        await FileSystem.deleteAsync(tempFileUri, { idempotent: true }).catch(
          (e) => console.error("Cleanup failed:", e)
        );
      }
      return null; // Return null on error
    }
  }

  /**
   * Manages the playback queue using Expo AV Sound objects.
   */
  private async playQueue(): Promise<void> {
    // Added check: Don't start playing if we are in the middle of processing a batch
    if (this.isSpeaking || this.audioQueue.length === 0) {
      return;
    }
    this.chucksIdError.sort((a, b) => a - b); // Sort the error IDs for easier processing
    // Check if the next chunk ID is in the error list
    while (this.chucksIdError[0] === this.currentChunkId + 1) {
      console.log(
        `TTS Service: Skipping chunk ID ${this.chucksIdError[0]} due to previous error.`
      );
      // Skip the chunk that failed
      this.currentChunkId += 1; 
      // Remove the chunk ID from the error list
      this.chucksIdError.shift();
    }
    // Check if we meet next id chuck = currentChunkId + 1
    if (this.audioQueue[0].id !== this.currentChunkId + 1) {
      return; // Wait for the next chunk to be ready
    }

    this.isSpeaking = true;
    this.currentSoundObject = this.audioQueue.shift()!;
    // Increment the current chunk ID
    this.currentChunkId += 1;

    console.log(
      `TTS Service: Playing next audio segment from: ${this.currentSoundObject.fileUri}`
    );
    // Load the sound object
    const { sound } = await Audio.Sound.createAsync(
      { uri: this.currentSoundObject.fileUri },
      { shouldPlay: false } // IMPORTANT: Still load without playing immediately
    );
    this.currentSoundObject.sound = sound; // Store the sound object in the currentSoundObject

    this.currentSoundObject.sound.setOnPlaybackStatusUpdate(
      this._onPlaybackStatusUpdate
    );
    this.currentSoundObject.sound.setProgressUpdateIntervalAsync(200); // Update min every 200ms
    this.currentSoundObject.sound.playAsync().catch(async (error) => {
      console.error(
        `TTS Service: Error starting playback for ${this.currentSoundObject?.fileUri}:`,
        error
      );
      await this._cleanupCurrentSound(true);
      this.playQueue();
    });
  }

  /**
   * Callback for Expo AV playback status updates.
   */
  private async _onPlaybackStatusUpdate(
    status: AVPlaybackStatus
  ): Promise<void> {
    if (!status.isLoaded) {
      if (status.error) {
        console.error(`TTS Playback Error (isLoaded=false): ${status.error}`);
        if (this.isSpeaking && this.currentSoundObject) {
          await this._cleanupCurrentSound(true);
          this.playQueue();
        }
      }
      return; // Sound not loaded
    }
    if (status.didJustFinish) {
      console.log(
        `TTS Service: Audio segment finished: ${this.currentSoundObject?.fileUri}`
      );
      await this._cleanupCurrentSound(false);
      this.playQueue();
    } else if (status.error) {
      console.error(`TTS Playback Error: ${status.error}`);
      await this._cleanupCurrentSound(true);
      this.playQueue();
    }
  }

  /**
   * Internal helper to unload sound, remove listener, delete file, and reset state.
   */
  private async _cleanupCurrentSound(hadError: boolean): Promise<void> {
    if (!this.currentSoundObject) return;
    const soundToClean = this.currentSoundObject.sound;
    const fileToClean = this.currentSoundObject.fileUri;
    this.currentSoundObject = null;
    this.isSpeaking = false;
    console.log(`TTS Service: Cleaning up sound and file: ${fileToClean}`);
    try {
      if (soundToClean) {
        soundToClean.setOnPlaybackStatusUpdate(null);
        await soundToClean.unloadAsync();
      }
    } catch (e) {
      console.error(`TTS Service: Error unloading sound ${fileToClean}:`, e);
    }
    try {
      await FileSystem.deleteAsync(fileToClean, { idempotent: true });
    } catch (e) {
      console.error(`TTS Service: Error deleting file ${fileToClean}:`, e);
    }
  }

  /**
   * Stops the currently playing audio, unloads it, deletes the temp file, and clears the queue.
   */
  async stop(): Promise<void> {
    console.log("TTS Service: Stop requested.");
    if (this.currentSoundObject) {
      console.log(
        `TTS Service: Stopping current sound: ${this.currentSoundObject.fileUri}`
      );
      if (this.currentSoundObject.sound) {
        await this.currentSoundObject.sound
          .stopAsync()
          .catch((e) => console.error("Error stopping sound:", e));
      }
      await this._cleanupCurrentSound(false);
    }
    if (this.audioQueue.length > 0) {
      console.log(
        `TTS Service: Clearing ${this.audioQueue.length} items from queue...`
      );
      const cleanupPromises = this.audioQueue.map((item) =>
        this._cleanupQueueItem(item)
      );
      this.audioQueue = []; // Clear array immediately
      await Promise.all(cleanupPromises).catch((e) =>
        console.error("Error during queue cleanup:", e)
      );
      console.log("TTS Service: Queue cleared.");
    }
    this.isSpeaking = false; // Ensure flag is false
  }

  // Helper for cleaning up a single queue item during stop()
  private async _cleanupQueueItem(item: QueueItem): Promise<void> {
    try {
      if (item.sound) {
        item.sound.setOnPlaybackStatusUpdate(null);
        await item.sound.unloadAsync();
      }
    } catch (e) {
      console.error(`Error unloading queued sound ${item.fileUri}:`, e);
    }
    try {
      await FileSystem.deleteAsync(item.fileUri, { idempotent: true });
    } catch (e) {
      console.error(`Error deleting queued file ${item.fileUri}:`, e);
    }
  }

  /**
   * Checks if the TTS service is currently playing audio.
   */
  isCurrentlySpeaking(): boolean {
    return this.isSpeaking;
  }

  isAllDone(): boolean {
    return this.audioQueue.length === 0 && !this.isSpeaking;
  }
}

export default TextToSpeechService;
