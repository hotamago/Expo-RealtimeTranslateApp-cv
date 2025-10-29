import React, { useState, useCallback, useEffect, useRef } from "react";
import {
  StyleSheet,
  TouchableOpacity,
  View,
  ScrollView,
  FlatList,
  ActivityIndicator, // Import ActivityIndicator
  Modal, // Import Modal for overlay
  Animated, // Import Animated
} from "react-native";

import { LANGUAGES, LIST_CHAR_SPLIT_SENTENCE, Language } from "@/constants/TranslationConfig";
import { ThemedText } from "@/components/ThemedText";
import { ThemedView } from "@/components/ThemedView";
import { LanguageDropdown } from "@/components/LanguageDropdown";
import { IconSymbol } from "@/components/ui/IconSymbol";
import { useThemeColor } from "@/hooks/useThemeColor";

import SpeechRecognition from "@/services/api/speechRecognition";
import Translation from "@/services/realtime/translation";
import TextToSpeech from "@/services/api/textToSpeech";

import {
  useAudioRecorder,
} from '@siteed/expo-audio-studio';

// Define the structure of a message in the chat
interface Message {
  id: string;
  originalText: string; // Original spoken text
  translatedText: string; // Translated text
  sourceLanguage: Language;
  targetLanguage: Language;
  timestamp: Date;
  idAudio: string;
}

export default function TwoWayTranslateScreen() {
  const audioRecorder = useAudioRecorder();
  const SpeechRecognitionService = useRef(new SpeechRecognition()).current;
  SpeechRecognitionService.setAudioRecorder(audioRecorder);
  const TranslationService = useRef(new Translation()).current;
  const TextToSpeechService = useRef(new TextToSpeech()).current;

  // State for the two languages
  const [language1, setLanguage1] = useState<Language>(LANGUAGES[0]);
  const [language2, setLanguage2] = useState<Language>(LANGUAGES[1]);

  // Recording state (which side is recording)
  const [isRecordingSide1, setIsRecordingSide1] = useState(false);
  const [isRecordingSide2, setIsRecordingSide2] = useState(false);

  const [idRecording, setIdRecording] = useState(-1);

  // Chat messages history
  const [messages, setMessages] = useState<Message[]>([]);

  // Loading state
  const [isLoading, setIsLoading] = useState(false); // Add loading state

  // Audio level state
  const [audioLevel, setAudioLevel] = useState(0); // State for audio level (0 to 1)
  const animatedAudioLevel = useRef(new Animated.Value(0)).current; // Animated value for smooth transition

  // Theme colors
  const tintColor = useThemeColor({}, "tint");
  const backgroundColor = useThemeColor({}, "background");
  const textColor = useThemeColor({}, "text");
  const textWhiteColor = useThemeColor({}, "textWhite");
  const backgroundLightColor = useThemeColor({}, "backgroundLight");

  // Set up speech recognition listeners
  useEffect(() => {
    const handleSpeechResult = async (result: { text: string, base_language:string }) => {
      setIsLoading(true); // Start loading
      let temp_language1 = language1;
      let temp_language2 = language2;
      try {
        if (idRecording == 0 && temp_language1.code === "auto"){
          // Find the language of the result
          const detectedLangObj = LANGUAGES.find(lang => lang.code === result.base_language);
          if (detectedLangObj) {
            setLanguage1(detectedLangObj);
            temp_language1 = detectedLangObj;
          }
        }

        if (idRecording == 1 && temp_language2.code === "auto"){
          // Find the language of the result
          const detectedLangObj = LANGUAGES.find(lang => lang.code === result.base_language);
          if (detectedLangObj) {
            setLanguage2(detectedLangObj);
            temp_language2 = detectedLangObj;
          }
        }
        setIdRecording(-1); // Reset idRecording after processing

        // If the languages are the same, set language2 to a different one not auto
        if (temp_language1.code === temp_language2.code) {
          if (idRecording == 0) {
            const differentLanguage = LANGUAGES.find(lang => lang.code !== temp_language1.code && lang.code !== "auto");
            if (differentLanguage) {
              setLanguage2(differentLanguage);
              temp_language2 = differentLanguage;
            }
          } else {
            const differentLanguage = LANGUAGES.find(lang => lang.code !== temp_language2.code && lang.code !== "auto");
            if (differentLanguage) {
              setLanguage1(differentLanguage);
              temp_language1 = differentLanguage;
            }
          }
        }

        const sourceLanguage = idRecording == 0 ? temp_language1 : temp_language2;
        const targetLanguage = idRecording == 0 ? temp_language2 : temp_language1;

        // console.log("language1:", temp_language1.code, "language2:", temp_language2.code);
        // console.log("sourceLanguage:", sourceLanguage.code, "targetLanguage:", targetLanguage.code);
        // console.log("Recognized text:", result.text);

        let recognizedText = result.text.trim();

        // Add . to the current recognition text if it doesn't end with in LIST_CHAR_SPLIT_SENTENCE
        const lastChar = recognizedText.charAt(recognizedText.length - 1);
        if (!LIST_CHAR_SPLIT_SENTENCE.includes(lastChar)) {
          recognizedText += ".";
        }

        TranslationService.reset();
        let translatedText = await TranslationService.translate(recognizedText, sourceLanguage.code, targetLanguage.code);

        // Add . to the translated text if it doesn't end with in LIST_CHAR_SPLIT_SENTENCE
        const lastCharTranslated = translatedText.charAt(translatedText.length - 1);
        if (!LIST_CHAR_SPLIT_SENTENCE.includes(lastCharTranslated)) {
          translatedText += ".";
        }

        // TTS for the translated text
        const idAudio = await TextToSpeechService.addContent(translatedText, targetLanguage.code);

        if (!idAudio) {
          console.error("Failed to generate audio for translated text.");
          setIsLoading(false); // Stop loading on error
          return;
        }

        // Create a new message object
        const newMessage: Message = {
          id: Date.now().toString(),
          originalText: recognizedText,
          translatedText: translatedText,
          sourceLanguage: sourceLanguage,
          targetLanguage: targetLanguage,
          timestamp: new Date(),
          idAudio: idAudio,
        };

        setMessages((prevMessages) => [...prevMessages, newMessage]);

        // Play the translated audio
        // Stop any ongoing TTS before playing the new audio
        await TextToSpeechService.stop();
        await TextToSpeechService.speak(idAudio);
      } catch (error) {
        console.error("Error during speech result processing:", error);
        // Optionally show an error message to the user
      } finally {
        setIsLoading(false); // Stop loading regardless of success or error
      }
    };

    const handleSpeechError = (error: any) => {
      console.error("Speech recognition error:", error);
      setIsRecordingSide1(false);
      setIsRecordingSide2(false);
    };

    const handleSpeechEnd = () => {
      console.log("Speech recognition ended");
      setIsRecordingSide1(false);
      setIsRecordingSide2(false);
      setAudioLevel(0); // Reset audio level on end
      Animated.timing(animatedAudioLevel, {
        toValue: 0,
        duration: 100, // Quick fade out
        useNativeDriver: false, // Height animation not supported by native driver
      }).start();
    };

    const handleAudioLevelUpdate = (data: { level: number }) => {
      // Update audio level state
      const newLevel = Math.min(1, Math.max(0, data.level)); // Clamp level between 0 and 1
      setAudioLevel(newLevel);
      // Animate the audio level change
      Animated.timing(animatedAudioLevel, {
        toValue: newLevel,
        duration: 50, // Smooth transition duration
        useNativeDriver: false, // Height animation not supported by native driver
      }).start();
    };

    // Add event listeners
    SpeechRecognitionService.addEventListener("onResult", handleSpeechResult);
    SpeechRecognitionService.addEventListener("onError", handleSpeechError);
    SpeechRecognitionService.addEventListener("onEnd", handleSpeechEnd);
    SpeechRecognitionService.addEventListener("onAudioLevel", handleAudioLevelUpdate);

    // Clean up listeners when component unmounts
    return () => {
      SpeechRecognitionService.removeEventListener(
        "onResult",
        handleSpeechResult
      );
      SpeechRecognitionService.removeEventListener(
        "onError",
        handleSpeechError
      );
      SpeechRecognitionService.removeEventListener("onEnd", handleSpeechEnd);
      SpeechRecognitionService.removeEventListener(
        "onAudioLevel",
        handleAudioLevelUpdate
      );
    };
  }, [
    isRecordingSide1,
    isRecordingSide2,
    language1,
    language2,
    animatedAudioLevel, // Add animatedAudioLevel to dependencies
    idRecording,
    audioLevel,
    messages,
  ]);

  // Check if two languages are the same or if both are set to "auto"
  useEffect(() => {
    if (language1.code === language2.code) {
      // Set language2 to the first language are different from the second one
      const differentLanguage = LANGUAGES.find((lang) => lang.code !== language1.code);
      if (differentLanguage) {
        setLanguage2(differentLanguage);
      }
    }
  }, [language1, language2]);

  // Toggle recording for side 1
  const toggleRecordingSide1 = async () => {
    if (isRecordingSide2 || isLoading) return; // Prevent recording on side 1 if side 2 is active or loading
    if (isRecordingSide1) {
      await SpeechRecognitionService.stopRecording();
      // Resetting state is handled by handleSpeechEnd
    } else {
      setIdRecording(0);
      setAudioLevel(0); // Reset level before starting
      Animated.timing(animatedAudioLevel, { toValue: 0, duration: 0, useNativeDriver: false }).start();
      setIsRecordingSide1(true);
      SpeechRecognitionService.setLanguage(language1.code);
      await SpeechRecognitionService.startRecording();
    }
  };

  // Toggle recording for side 2
  const toggleRecordingSide2 = async () => {
    if (isRecordingSide1 || isLoading) return; // Prevent recording on side 2 if side 1 is active or loading
    if (isRecordingSide2) {
      await SpeechRecognitionService.stopRecording();
      // Resetting state is handled by handleSpeechEnd
    } else {
      setIdRecording(1);
      setAudioLevel(0); // Reset level before starting
      Animated.timing(animatedAudioLevel, { toValue: 0, duration: 0, useNativeDriver: false }).start();
      setIsRecordingSide2(true);
      SpeechRecognitionService.setLanguage(language2.code);
      await SpeechRecognitionService.startRecording();
    }
  };

  // Function to speak a message
  const speakMessage = async (message: Message) => {
    await TextToSpeechService.stop();
    await TextToSpeechService.speak(message.idAudio);
  };

  // Clear all messages
  const clearMessages = () => {
    setMessages([]);
    TextToSpeechService.reset();
  };

  // Render each message in the chat
  const renderMessage = ({ item }: { item: Message }) => {
    const isFirstLanguage = item.sourceLanguage.code === language1.code;

    return (
      <View
        style={[
          styles.messageContainer,
          isFirstLanguage ? styles.messageLeft : styles.messageRight,
        ]}
      >
        <View
          style={[
            styles.messageBubble,
            isFirstLanguage ? styles.bubbleLeft : styles.bubbleRight,
            { backgroundColor: isFirstLanguage ? tintColor + "20" : tintColor },
          ]}
        >
          {/* Source language text */}
          <ThemedText
            style={[
              styles.messageText,
              isFirstLanguage ? {} : { color: textWhiteColor },
            ]}
          >
            {item.originalText}
          </ThemedText>

          {/* Separator line */}
          <View
            style={[
              styles.separator,
              { backgroundColor: isFirstLanguage ? tintColor : backgroundLightColor },
            ]}
          />

          {/* Translated text */}
          <View style={styles.translationContainer}>
            <ThemedText
              style={[
                styles.translatedText,
                isFirstLanguage ? {} : { color: textWhiteColor },
              ]}
            >
              {item.translatedText}
            </ThemedText>

            {/* Play button */}
            <TouchableOpacity
              style={[
                styles.playButton,
                { backgroundColor: backgroundLightColor },
              ]}
              onPress={() =>
                speakMessage(item)
              }
            >
              <IconSymbol
                name="play.fill"
                size={16}
                color={tintColor}
              />
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  };

  // Calculate dynamic height for the audio level indicator
  const audioIndicatorHeight = animatedAudioLevel.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 44], // Max height of 44 (same as clear button)
    extrapolate: 'clamp',
  });

  return (
    <ThemedView style={styles.container}>
      {/* Loading Overlay */}
      <Modal
        transparent={true}
        animationType="none"
        visible={isLoading}
        onRequestClose={() => {}} // Required for Android
      >
        <View style={styles.loadingOverlay}>
          <ActivityIndicator size="large" color={tintColor} />
        </View>
      </Modal>

      <ThemedText type="title" style={styles.title}>
        Two-Way Translation
      </ThemedText>

      {/* Language selection dropdowns */}
      <View style={styles.languageSelectionContainer}>
        <View style={styles.dropdownWrapper}>
          <LanguageDropdown
            label="First Language"
            value={language1}
            options={LANGUAGES}
            onSelect={setLanguage1}
          />
        </View>
        <View style={styles.dropdownWrapper}>
          <LanguageDropdown
            label="Second Language"
            value={language2}
            options={LANGUAGES}
            onSelect={setLanguage2}
          />
        </View>
      </View>

      {/* Messages/chat container */}
      <View style={styles.messagesContainer}>
        {messages.length === 0 ? (
          <ThemedView style={styles.emptyStateContainer}>
            <ThemedText style={styles.emptyStateText}>
              Start a conversation by pressing one of the record buttons below
            </ThemedText>
          </ThemedView>
        ) : (
          <FlatList
            data={messages}
            renderItem={renderMessage}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.messagesList}
          />
        )}
      </View>

      {/* Control buttons */}
      <View style={styles.controlsContainer}>
        {/* Record button for language 1 */}
        <TouchableOpacity
          style={[
            styles.recordButton,
            { backgroundColor: isRecordingSide1 ? "#ff4c4c" : backgroundLightColor },
            (isLoading || isRecordingSide2) && styles.disabledButton // Add disabled style
          ]}
          onPress={toggleRecordingSide1}
          disabled={isLoading || isRecordingSide2} // Disable when loading or other side is recording
        >
          <ThemedText style={styles.languageBtnText}>
            {language1.name}
          </ThemedText>
          <IconSymbol
            name="mic.fill"
            size={24}
            color={isRecordingSide1 ? "#fff" : textColor}
          />
        </TouchableOpacity>

        {/* Audio Level Indicator or Clear Button */}
        <View style={styles.centerControl}>
          {isRecordingSide1 || isRecordingSide2 ? (
            // Show Audio Level Indicator when recording
            <View style={styles.audioLevelContainer}>
              <Animated.View
                style={[
                  styles.audioLevelIndicator,
                  { height: audioIndicatorHeight, backgroundColor: tintColor },
                ]}
              />
            </View>
          ) : messages.length > 0 && !isLoading ? (
            // Show Clear Button when not recording and messages exist
            <TouchableOpacity
              style={[styles.clearButton, { backgroundColor: tintColor + "20" }]}
              onPress={clearMessages}
              disabled={isLoading} // Disable when loading
            >
              <IconSymbol name="xmark.circle.fill" size={20} color={tintColor} />
            </TouchableOpacity>
          ) : (
            // Placeholder when neither recording nor clear button is shown
            <View style={styles.clearButtonPlaceholder} />
          )}
        </View>

        {/* Record button for language 2 */}
        <TouchableOpacity
          style={[
            styles.recordButton,
            { backgroundColor: isRecordingSide2 ? "#ff4c4c" : backgroundLightColor },
             (isLoading || isRecordingSide1) && styles.disabledButton // Add disabled style
          ]}
          onPress={toggleRecordingSide2}
          disabled={isLoading || isRecordingSide1} // Disable when loading or other side is recording
        >
          <ThemedText style={styles.languageBtnText}>
            {language2.name}
          </ThemedText>
          <IconSymbol
            name="mic.fill"
            size={24}
            color={isRecordingSide2 ? "#fff" : textColor}
          />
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
    marginBottom: 16,
  },
  dropdownWrapper: {
    flex: 1,
    marginHorizontal: 4,
  },
  messagesContainer: {
    flex: 1,
    marginBottom: 16,
  },
  messagesList: {
    paddingVertical: 10,
  },
  messageContainer: {
    marginVertical: 8,
    width: "80%",
  },
  messageLeft: {
    alignSelf: "flex-start",
  },
  messageRight: {
    alignSelf: "flex-end",
  },
  messageBubble: {
    borderRadius: 16,
    padding: 12,
    minWidth: 120,
  },
  bubbleLeft: {
    borderBottomLeftRadius: 4,
  },
  bubbleRight: {
    borderBottomRightRadius: 4,
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
  },
  separator: {
    height: 1,
    marginVertical: 8,
  },
  translationContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  translatedText: {
    fontSize: 15,
    lineHeight: 20,
    flex: 1,
  },
  playButton: {
    marginLeft: 8,
    width: 26,
    height: 26,
    borderRadius: 13,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgb(207, 207, 207)",
  },
  controlsContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 20,
    minHeight: 60, // Ensure container has enough height for indicator
  },
  recordButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16, // Adjust padding if needed
    borderRadius: 24,
    minWidth: 120, // Ensure minimum width
    height: 48, // Fixed height
  },
  disabledButton: { // Style for disabled buttons
    opacity: 0.5,
  },
  languageBtnText: {
    marginRight: 8,
    fontWeight: "500",
    fontSize: 14, // Adjust font size if needed
  },
  centerControl: { // Container for the center element (clear button or audio indicator)
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  clearButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  clearButtonPlaceholder: { // Style for the placeholder
    width: 44,
    height: 44,
  },
  audioLevelContainer: { // Container for the visualizer
    width: 44,
    height: 44,
    borderRadius: 22, // Make it circular
    backgroundColor: 'rgba(0, 0, 0, 0.1)', // Light background for the container
    justifyContent: 'flex-end', // Align indicator to the bottom
    alignItems: 'center',
    overflow: 'hidden', // Clip the indicator bar
  },
  audioLevelIndicator: { // The actual indicator bar
    width: '100%', // Take full width of container
    // Height is animated
  },
  emptyStateContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  emptyStateText: {
    textAlign: "center",
    color: "#888",
  },
  recognitionContainer: {
    position: "absolute",
    bottom: 0,
    left: 16,
    right: 16,
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    borderRadius: 16,
    padding: 16,
    marginBottom: 8,
  },
  recognitionText: {
    color: "white",
    textAlign: "center",
  },
  loadingOverlay: { // Style for the loading overlay
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.3)', // Semi-transparent background
  },
});
