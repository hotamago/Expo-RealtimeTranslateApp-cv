import {
  API_CONFIG,
  SPEECH_RECOGNITION_OPTIONS,
  CheckTextEndWithPunctuation,
} from "@/constants/TranslationConfig";
import {
  RecordingConfig,
  UseAudioRecorderState,
  ExpoAudioStreamModule,
  AudioAnalysis,
  AudioDataEvent,
  DataPoint,
} from "@siteed/expo-audio-studio";
import { Platform } from "react-native"; // added for platform detection
import { useRef } from "react";

// Helper function to convert base64 to ArrayBuffer
const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const binary_string = atob(base64);
  const len = binary_string.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary_string.charCodeAt(i);
  }
  return bytes.buffer;
};

// Define the interface
export interface WsDataTranscript {
  text: string;
  begin_timestamp: number;
  end_timestamp: number;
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
  private recognizedText: string = "";
  private currentRecognizedText: string = "";
  private language: string = "auto"; // New property for selected language, default to "auto"
  private listeners: Map<string, Function[]> = new Map(); // Event listeners
  private ws: WebSocket | null = null; // WebSocket connection
  private audioLevel: number = 0; // New property for audio level
  private audioLevelFrame: number[] = []; // New property for audio level frame
  private audioLevelUpdateInterval: any = null; // New property for audio level update interval

  // New properties for sentence end detection
  private lastTranscriptTimestamp: number = 0;
  private sentenceTimeout: any = null;

  constructor() {
    this.listeners.set("onResult", []);
    this.listeners.set("onError", []);
    this.listeners.set("onStart", []);
    this.listeners.set("onEnd", []);
    this.listeners.set("onAudioLevel", []); // New event for audio level updates

    // Bind methods to maintain the correct "this"
    this.audioLevelUpdate = this.audioLevelUpdate.bind(this);
    this.audioStreamUpdate = this.audioStreamUpdate.bind(this);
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

  async startRecording(): Promise<void> {
    if (this.audioRecorder?.isRecording) {
      return;
    }
    // Reset
    this.currentRecognizedText = ""; // Reset current recognized text

    try {
      const { status } = await ExpoAudioStreamModule.requestPermissionsAsync();
      if (status !== "granted") {
        // Handle permission denied case
        throw new Error("Permission to access microphone denied");
      }

      // Initialize WebSocket connection
      if (!SPEECH_RECOGNITION_OPTIONS.debug) {
        const language = this.language || "en";
        this.ws = new WebSocket(
          `${API_CONFIG.speech.endpoint}/${language}?device=${Platform.OS}`
        );
        await new Promise<void>((resolve, reject) => {
          if (!this.ws) return reject(new Error("WebSocket not initialized"));
          this.ws.onopen = () => resolve();
          this.ws.onerror = () =>
            reject(new Error("WebSocket connection error"));
        });
      }

      if (this.ws) {
        this.ws.onmessage = (event: MessageEvent) => {
          const data = event.data;
          if (typeof data === "string") {
            if (data.length > 0) {
              // data is a json string, parse it to WsDataTranscript
              let jsonData: WsDataTranscript;
              try {
                jsonData = JSON.parse(data);
              } catch (error) {
                console.error("Error parsing JSON:", error);
                return;
              }
              this.currentRecognizedText = jsonData.text;
              this.recognizedText = this.recognizedText + (this.recognizedText.length > 0 ? " " : "") + jsonData.text;
              if (this.language === "auto") {
                this.language = jsonData.language; // Update language if it's auto-detected
              }
              this.emit("onResult", { value: this.recognizedText, language: jsonData.language });

              // Update transcript timestamp and reschedule sentence timeout
              this.lastTranscriptTimestamp = Date.now();
              if (this.sentenceTimeout) clearTimeout(this.sentenceTimeout);
              this.sentenceTimeout = setTimeout(() => {
                if (!CheckTextEndWithPunctuation(this.recognizedText.trim())) {
                  this.recognizedText = this.recognizedText.trim() + ".";
                  this.emit("onResult", { value: this.recognizedText, language: jsonData.language });
                }
              }, API_CONFIG.speech.time_wait_end_sentence);
            }
          }
        };

        this.ws.onclose = async () => {
          await this.audioRecorder?.stopRecording();
          this.emit("onEnd");
        };
        this.ws.onerror = async (error: Event) => {
          await this.audioRecorder?.stopRecording();
          const errMsg =
            error && (error as any).message
              ? (error as any).message
              : "Speech recognition error occurred";
          this.emit("onError", new Error(errMsg));
        };
      }

      // Set function for audio level updates
      config.onAudioAnalysis = this.audioLevelUpdate;

      // Set function for audio stream data
      config.onAudioStream = this.audioStreamUpdate;

      // Set audioLevelUpdateInterval
      this.audioLevelUpdateInterval = setInterval(() => {
        if (this.audioLevelFrame.length > 0) {
           // Calculate audio level based on energy value
            this.audioLevel = this.audioLevelFrame.shift() || 0; // Get the first value and remove it from the array
            // Emit audio level event
            this.emit("onAudioLevel", { level: this.audioLevel });
        }
      }, 100); // Emit every second

      const startResult = await this.audioRecorder?.startRecording(config);
      if (!startResult) {
        throw new Error("Failed to start recording");
      }
      this.emit("onStart");
    } catch (error) {
      this.cleanTemp(); // Clean up if there was an error
      this.emit("onError", error);
    }
  }

  async stopRecording(): Promise<void> {
    // Check if the audio recorder is recording
    try {
      console.log("Stopping recording...");
      if (this.audioRecorder?.isRecording) {
        const result = await this.audioRecorder?.stopRecording();
        if (!result) {
          throw new Error("Failed to stop recording");
        }
      }

      // Add final punctuation if needed
      if (
        this.recognizedText.trim().length > 0 &&
        !CheckTextEndWithPunctuation(this.recognizedText.trim())
      ) {
        // Add a period at the end of the recognized text
        this.recognizedText = this.recognizedText.trim() + ".";
        this.emit("onResult", { value: this.recognizedText });
      }

      // Clear any pending sentence timeout
      if (this.sentenceTimeout) {
        clearTimeout(this.sentenceTimeout);
        this.sentenceTimeout = null;
      }

      // Close WebSocket connection
      if (this.ws) {
        // Send text close message to server if needed
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send("close"); // Send close message to server
          // Wait for the server to process the close message and get last flush transcript then add to recognizedText
          await new Promise((resolve) => {
            setTimeout(() => {
              resolve(null);
            }, 10); // Wait for 1 second before closing the WebSocket
          });
        }

        this.ws.close();
        this.ws = null;
      }

      this.emit("onEnd");
    } catch (error) {
      this.cleanTemp(); // Clean up if there was an error
      // Handle error during stop recording
      this.emit("onError", error);
    }
  }

  private audioLevelUpdate = async (data: AudioAnalysis): Promise<void> => {
    for (let i = 0; i < data.dataPoints.length; i++) {
      const audioData: DataPoint = data.dataPoints[i];
      const level = Math.min(audioData.rms / 0.3, 1.0)
      this.audioLevelFrame.push(level); // Push the level to the array
    }
  };

  private audioStreamUpdate = async (data: AudioDataEvent): Promise<void> => {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        let audioBuffer: ArrayBufferLike | null = null;
        if (typeof data.data === "string") {
          // Platform-specific handling for base64 data
          if (Platform.OS === "android") {
            audioBuffer = base64ToArrayBuffer(data.data);
          } else {
            // For iOS and web, we can use the global Buffer if available
            if (typeof Buffer !== "undefined") {
              audioBuffer = Buffer.from(data.data, "base64").buffer;
            } else {
              // Fallback to our custom implementation
              audioBuffer = base64ToArrayBuffer(data.data);
            }
          }
        } else {
          audioBuffer = data.data.buffer;
        }

        // Send audio data to server
        this.ws.send(audioBuffer);
      } catch (error) {
        console.error("Error sending audio data:", error);
        this.emit("onError", error);
      }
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

  // Clear recognizedText
  public resetRecognizedText(): void {
    this.recognizedText = "";
    this.currentRecognizedText = "";
  }

  public setAudioRecorder(audioRecorder: UseAudioRecorderState): void {
    this.audioRecorder = audioRecorder;
  }

  public cleanTemp(): void {
    // Close WebSocket connection if it exists
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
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
