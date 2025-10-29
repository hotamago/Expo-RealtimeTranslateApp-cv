import {
  API_CONFIG,
} from "@/constants/TranslationConfig";
import {
  RecordingConfig,
  UseAudioRecorderState,
  ExpoAudioStreamModule,
  AudioAnalysis,
  AudioDataEvent,
  StartRecordingResult,
  AudioRecording,
  extractAudioData,
  DataPoint,
} from "@siteed/expo-audio-studio";
import { Platform } from "react-native"; // added for platform detection

// Define the interface
export interface SpeechResult {
  text: string;
  language: string;
}

const config: RecordingConfig = {
  interval: 500,
  enableProcessing: true, // Enable audio analysis
  sampleRate: 16000, // Sample rate in Hz (16000, 44100, or 48000)
  channels: 1, // Mono recording
  encoding: "pcm_16bit", // PCM encoding (pcm_8bit, pcm_16bit, pcm_32bit)

  // Optional: Configure audio compression
  compression: {
    enabled: false, // Set to true to enable compression
    format: "aac", // 'aac' or 'opus'
    bitrate: 128000, // Bitrate in bits per second
  },

  features: {
    rms: true, // Root Mean Square (RMS) value
  },

  autoResumeAfterInterruption: true,
  keepAwake: true,
};

class SpeechRecognitionService {
  private audioRecorder: UseAudioRecorderState | null = null;
  private listeners: Map<string, Function[]> = new Map(); // Event listeners
  private audioLevel: number = 0; // New property for audio level
  private language: string = "auto"; // Default language
  private audioLevelFrame: number[] = []; // New property for audio level frame
  private audioLevelUpdateInterval: any = null; // New property for audio level update interval

  constructor() {
    this.listeners.set("onStart", []); // Event for recording start
    this.listeners.set("onEnd", []); // Event for recording end
    this.listeners.set("onResult", []); // Event for recognized text
    this.listeners.set("onError", []); // Event for recording start
    this.listeners.set("onAudioLevel", []); // New event for audio level updates

    // Bind methods to maintain the correct "this"
    this.audioLevelUpdate = this.audioLevelUpdate.bind(this);
  }

  addEventListener(event: string, callback: Function): void {
    if (this.listeners.has(event)) {
      this.listeners.get(event)?.push(callback);
    }
  }

  removeEventListener(event: string, callback: Function): void {
    if (this.listeners.has(event)) {
      const callbacks = this.listeners.get(event) || [];
      const index = callbacks.indexOf(callback);
      if (index !== -1) {
        callbacks.splice(index, 1);
      }
    }
  }

  private emit(event: string, ...args: any[]): void {
    if (this.listeners.has(event)) {
      this.listeners.get(event)?.forEach((callback) => {
        callback(...args);
      });
    }
  }

  isRecording(): boolean {
    return this.audioRecorder?.isRecording || false;
  }

  async startRecording(): Promise<StartRecordingResult | null> {
    try {
      // Check if the audio recorder is already recording
      if (this.audioRecorder?.isRecording) {
        throw new Error("Already recording");
      }
      const { status } = await ExpoAudioStreamModule.requestPermissionsAsync();
      if (status !== "granted") {
        // Handle permission denied case
        throw new Error("Permission to access microphone denied");
      }

      // Set function for audio level updates
      config.onAudioAnalysis = this.audioLevelUpdate;

      // Set audioLevelUpdateInterval
      this.audioLevelUpdateInterval = setInterval(() => {
        if (this.audioLevelFrame.length > 0) {
           // Calculate audio level based on energy value
            this.audioLevel = this.audioLevelFrame.shift() || 0; // Get the first value and remove it from the array
            // Emit audio level event
            this.emit("onAudioLevel", { level: this.audioLevel });
        }
      }, 10);

      // Start recording
      const result = await this.audioRecorder?.startRecording(config);
      if (!result) {
        throw new Error("Failed to start recording");
      }
      this.emit("onStart");

      return result;
    } catch (error) {
      this.cleanTemp(); // Clean up temp files if needed
      // Close WebSocket if there was an error
      this.emit("onError", `Start: ${error}`);
    }
    return null;
  }

  async stopRecording(): Promise<void> {
    // Check if the audio recorder is recording
    try {
      if (!this.audioRecorder?.isRecording) {
        throw new Error("Not recording");
      }
      const result: AudioRecording | null =
        await this.audioRecorder?.stopRecording();
      // Check if the result is null
      if (!result) {
        throw new Error("No result from stopRecording");
      }
      
      // Clean up audio level update interval
      if (this.audioLevelUpdateInterval) {
        clearInterval(this.audioLevelUpdateInterval);
        this.audioLevelUpdateInterval = null;
      }

      // Process the recorded audio data
      const audioData = await extractAudioData({
        fileUri: result.fileUri,
        includeBase64Data: true,
        position: 0,
        length: result.size,
      });

      // Send audio data to server API_CONFIG.speech.endpoint, method POST
      /*
      class SpeechToTextRequest(BaseModel):
        base_language: str
        audio: str  # Base64 encoded audio data
      */
      const audioDataBase64 = audioData.base64Data || ""; // Base64 encoded audio data
      const response = await fetch(API_CONFIG.speech.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          base_language: this.language,
          audio: audioDataBase64,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to send audio data to server");
      }
      const responseData = await response.json();
      if (responseData.status !== "success") {
        throw new Error(responseData.error);
      }

      // Check if the response contains the recognized text
      if (!responseData.data || !responseData.data.text) {
        throw new Error("No recognized text in response");
      }

      // If language is "auto", set the language from the response
      if (this.language == "auto") {
        this.language = responseData.data.language;
      }

      
      this.emit("onResult", {
        text: responseData.data.text,
        base_language: this.language,
      });
      this.emit("onEnd");
      // Check if the recognized text ends with punctuation
      // return responseData.data.text;
    } catch (error) {
      this.cleanTemp(); // Clean up temp files if needed
      this.emit("onEnd");
      this.emit("onError", `Stop: ${error}`);
    }
  }

  private audioLevelUpdate = async (data: AudioAnalysis): Promise<void> => {
    for (let i = 0; i < data.dataPoints.length; i++) {
      const audioData: DataPoint = data.dataPoints[i];
      const level = Math.min(audioData.rms / 0.3, 1.0)
      this.audioLevelFrame.push(level); // Push the level to the array
    }
  };

  private async debugSpeechToTech(uri: string): Promise<string> {
    // Placeholder for native Android speech-to-text integration.
    // This function should call the Android native module to perform speech recognition.
    return "Simulated Android speech recognition result.";
  }

  // New setter method to update language from UI
  public setLanguage(language: string): void {
    this.language = language;
  }

  // Getter method to get current audio level
  public getAudioLevel(): number {
    return this.audioLevel;
  }

  public setAudioRecorder(audioRecorder: UseAudioRecorderState): void {
    this.audioRecorder = audioRecorder;
  }

  public cleanTemp(): void {
    // Stop the audio recorder if it exists
    if (this.audioRecorder?.isRecording) {
      this.audioRecorder.stopRecording();
    }
    // Clear the audio level update interval
    if (this.audioLevelUpdateInterval) {
      clearInterval(this.audioLevelUpdateInterval);
      this.audioLevelUpdateInterval = null;
    }
  }
}

export default SpeechRecognitionService;
