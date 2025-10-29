import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  StyleSheet,
  TouchableOpacity,
  Switch,
  View,
  Platform,
  Animated,
  Easing,
} from "react-native";

import { LANGUAGES, Language } from "@/constants/TranslationConfig";
import { ThemedText } from "@/components/ThemedText";
import { ThemedView } from "@/components/ThemedView";
import { LanguageDropdown } from "@/components/LanguageDropdown";
import { TextDisplay } from "@/components/TextDisplay";
import { IconSymbol } from "@/components/ui/IconSymbol";
import { useThemeColor } from "@/hooks/useThemeColor";

import SpeechRecognition from "@/services/realtime/speechRecognition";
import Translation from "@/services/realtime/translation";
import TextToSpeech from "@/services/realtime/textToSpeech";

import {
  useAudioRecorder,
} from '@siteed/expo-audio-studio';

export default function TranslateScreen() {
  const audioRecorder = useAudioRecorder();
  const SpeechRecognitionService = useRef(new SpeechRecognition()).current;
  SpeechRecognitionService.setAudioRecorder(audioRecorder);
  const TranslationService = useRef(new Translation()).current;
  const TextToSpeechService = useRef(new TextToSpeech()).current;

  const [isConfigured, setIsConfigured] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [sourceText, setSourceText] = useState("");
  const [translatedText, setTranslatedText] = useState("");
  const [sourceLanguage, setSourceLanguage] = useState<Language>(LANGUAGES[0]); // Auto-detect
  const [targetLanguage, setTargetLanguage] = useState<Language>(LANGUAGES[1]); // English
  const [audioLevel, setAudioLevel] = useState(0); // New state for audio level

  // Animation values for audio level visualization
  const audioLevelAnim = useRef(new Animated.Value(0)).current;

  const tintColor = useThemeColor({}, "tint");
  const backgroundColor = useThemeColor({}, "background");
  const textColor = useThemeColor({}, "text");
  const textWhiteColor = useThemeColor({}, "textWhite");
  const backgroundLightColor = useThemeColor({}, "backgroundLight");

  // Configure the tts
  useEffect(() => {
    const configure = async () => {
      try {
        await TextToSpeechService._configureAudio();
        setIsConfigured(true);
      } catch (error) {
        console.error("Error configuring TTS:", error);
      }
    };

    if (!isConfigured) {
      configure();
    }
  }, [isConfigured, targetLanguage]);

  // Update animation when audio level changes
  useEffect(() => {
    Animated.timing(audioLevelAnim, {
      toValue: audioLevel,
      duration: 100, // Quick but smooth animation
      useNativeDriver: false,
      easing: Easing.out(Easing.ease),
    }).start();
  }, [audioLevel]);

  // Set up speech recognition listeners
  useEffect(() => {
    const handleSpeechResult = async (result: { value: string, language: string }) => {
      setSourceText(result.value);
      let sourceLang = sourceLanguage;
      let targetLang = targetLanguage;
      if (sourceLanguage.code === "auto") {
        // Find the detected language from the result
        const detectedLanguage = LANGUAGES.find(lang => lang.code === result.language);
        if (detectedLanguage) {
          console.log("Detected language 1:", detectedLanguage.code);
          setSourceLanguage(detectedLanguage);
          sourceLang = detectedLanguage;
        }
      }

      if (sourceLang.code === targetLang.code) {
        // If source and target languages are the same set targetLang to different language
        const differentLanguage = LANGUAGES.find(lang => lang.code !== sourceLang.code && lang.code !== "auto");
        if (differentLanguage) {
          setTargetLanguage(differentLanguage);
          targetLang = differentLanguage;
        }
      }

      console.log("Detected language:", result.language);
      console.log("Source language:", sourceLang.code);
      console.log("Target language:", targetLang.code);
      
      if (!result.value) return;

      const translated = await TranslationService.translate(
        result.value,
        sourceLang.code,
        targetLang.code
      );

      setTranslatedText(translated);

      // Speak the translated text if it ends with a punctuation mark
      TextToSpeechService.speak(translated, targetLang.code);
    };

    const handleSpeechError = (error: any) => {
      console.error("Speech recognition error:", error);
      setIsRecording(false);
      setAudioLevel(0);
    };

    const handleSpeechEnd = () => {
      setIsRecording(false);
      setAudioLevel(0);
    };

    const handleAudioLevel = (data: { level: number }) => {
      setAudioLevel(data.level);
    };

    // Add event listeners using the stable service instance
    SpeechRecognitionService.addEventListener("onResult", handleSpeechResult);
    SpeechRecognitionService.addEventListener("onError", handleSpeechError);
    SpeechRecognitionService.addEventListener("onEnd", handleSpeechEnd);
    SpeechRecognitionService.addEventListener("onAudioLevel", handleAudioLevel);

    // Clean up listeners when the component unmounts
    return () => {
      SpeechRecognitionService.removeEventListener("onResult", handleSpeechResult);
      SpeechRecognitionService.removeEventListener("onError", handleSpeechError);
      SpeechRecognitionService.removeEventListener("onEnd", handleSpeechEnd);
      SpeechRecognitionService.removeEventListener("onAudioLevel", handleAudioLevel);
    };
  }, [sourceLanguage, targetLanguage]);

  // Toggle recording using the same instance
  const toggleRecording = async () => {
    if (isRecording) {
      console.log(audioRecorder.isRecording, audioRecorder.isPaused);
      await SpeechRecognitionService.stopRecording();
    } else {
      setIsRecording(true);
      SpeechRecognitionService.setLanguage(sourceLanguage.code); // Set the language for speech recognition
      await SpeechRecognitionService.startRecording();
    }
  };

  // Calculate the audio visualization styles
  // Map audio level (0-1) to a scale factor (1-1.8)
  const audioLevelScale = audioLevelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.8],
    extrapolate: 'clamp',
  });
  
  // Map audio level to opacity
  const audioLevelOpacity = audioLevelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.3, 0.8],
    extrapolate: 'clamp',
  });

  return (
    <ThemedView style={styles.container}>
      <ThemedText type="title" style={styles.title}>
        Real-time Translation
      </ThemedText>

      <View style={styles.languageSelectionContainer}>
        <View style={styles.dropdownWrapper}>
          <LanguageDropdown
            label="Source Language"
            value={sourceLanguage}
            options={LANGUAGES}
            onSelect={(language) => {
              setSourceLanguage(language);
            }}
          />
        </View>
        <View style={styles.dropdownWrapper}>
          <LanguageDropdown
            label="Target Language"
            value={targetLanguage}
            options={LANGUAGES.filter((lang) => lang.code !== "auto")}
            onSelect={(language) => {
              setTargetLanguage(language);
            }}
          />
        </View>
      </View>

      <View style={styles.textDisplaysContainer}>
        <TextDisplay title="Recognized Speech" text={sourceText} />

        <TextDisplay title="Translation" text={translatedText} />
      </View>

      {/* Updated Clear Button */}
      {(sourceText || translatedText) && (
        <TouchableOpacity 
          style={[styles.clearButton, { backgroundColor: tintColor + '20' }]} 
          onPress={() => {
            setSourceText("");
            setTranslatedText("");
            SpeechRecognitionService.resetRecognizedText();
            TranslationService.reset();
            TextToSpeechService.reset();
          }}
          activeOpacity={0.7}
        >
          <IconSymbol name="xmark.circle.fill" size={18} color={tintColor} />
          <ThemedText style={styles.clearButtonText}>Clear</ThemedText>
        </TouchableOpacity>
      )}

      {/* Audio Level Visualization Circle */}
      <View style={styles.recordButtonContainer}>
        {isRecording && (
          <Animated.View 
            style={[
              styles.audioLevelIndicator, 
              {
                borderColor: tintColor,
                transform: [{ scale: audioLevelScale }],
                opacity: audioLevelOpacity
              }
            ]} 
          />
        )}
        <TouchableOpacity
          style={[
            styles.recordButton,
            { backgroundColor: isRecording ? "#ff4c4c" : tintColor },
          ]}
          onPress={toggleRecording}
          activeOpacity={0.7}
        >
          <IconSymbol name="mic.fill" size={28} color={textWhiteColor} />
        </TouchableOpacity>
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 16,
  },
  title: {
    textAlign: "center",
    marginTop: 50,
    marginBottom: 20,
  },
  languageSelectionContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  dropdownWrapper: {
    flex: 1,
    marginHorizontal: 4,
  },
  apiToggleContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
    gap: 8,
  },
  textDisplaysContainer: {
    flex: 1,
    flexDirection: "column",
    marginBottom: 100,
  },
  recordButtonContainer: {
    position: "absolute",
    bottom: 30,
    alignSelf: "center",
    justifyContent: "center",
    alignItems: "center",
    width: 88,
    height: 88,
  },
  audioLevelIndicator: {
    position: "absolute",
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2,
    borderStyle: "solid",
  },
  recordButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: "center",
    alignItems: "center",
    elevation: 5,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
  },
  clearButton: {
    position: "absolute",
    left: 55,
    bottom: 45,
    alignSelf: "center",
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.2,
    shadowRadius: 1.5,
    elevation: 2,
  },
  clearButtonText: {
    marginLeft: 6,
    fontSize: 14,
    fontWeight: "500",
  },
});
