const IS_DEV = process.env.APP_VARIANT === 'development';

export interface Language {
  code: string;
  name: string;
}

export const LANGUAGES: Language[] = [
  { code: "auto", name: "Auto-Detect" },
  { code: "en", name: "English" },
  { code: "vi", name: "Vietnamese" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "ja", name: "Japanese" },
  { code: "ko", name: "Korean" },
  { code: "zh", name: "Chinese (Simplified)" },
  { code: "ru", name: "Russian" },
  { code: "ar", name: "Arabic" },
  { code: "hi", name: "Hindi" },
  { code: "pt", name: "Portuguese" },
  { code: "tr", name: "Turkish" },
];
let PREFIX_URL = "http://localhost:8580/api/v1.0/ai";
if (IS_DEV) {
  PREFIX_URL = "http://192.168.50.90:8580/api/v1.0/ai";
} else {
  PREFIX_URL = "https://nexttech.hotavn.com/api/v1.0/ai";
}

export const API_CONFIG = {
  translation: {
    endpoint: `${PREFIX_URL}/text-translate`,
  },
  speech: {
    endpoint: `${PREFIX_URL}/speech-to-text`,
    time_wait_end_sentence: 3000, // Milliseconds
  },
  tts: {
    endpoint: `${PREFIX_URL}/text-to-speech`,
  },
};

export const SPEECH_RECOGNITION_OPTIONS = {
  debug: false,
  punctuationPause: 300, // Milliseconds to wait after punctuation to execute TTS
};

export const TEXT_TO_SPEECH_OPTIONS = {
  debug: false,
};

export const LIST_CHAR_SPLIT_SENTENCE = [
  ".",
  "!",
  "?",
  ",",
  ";",
  "。",
  "\n"
];

export const LIST_CHAR_SPLIT_SENTENCE_TRANSLATE = [
  ".",
  "!",
  "?",
  ";",
  "。",
  "\n"
];

export const LIST_CHAR_SPLIT_SENTENCE_SPEAK = [
  ".",
  "!",
  "?",
  ";",
  "\n",
  "。",
  ",",
];

export const LIST_CHAR_SPLIT_SENTENCE_SPEAK_ACC = [
  ".",
  "!",
  "?",
  ";",
  "。",
  "\n",
];

export const CheckTextEndWithPunctuation = (text: string) => {
  const lastChar = text.trim().slice(-1);
  return LIST_CHAR_SPLIT_SENTENCE.includes(lastChar);
};