import {
  API_CONFIG,
  SPEECH_RECOGNITION_OPTIONS,
  LIST_CHAR_SPLIT_SENTENCE_TRANSLATE,
} from "@/constants/TranslationConfig";

// Helper function to find the last occurrence of multiple characters
function findLastIndexMultiple(str: string, chars: string[]): number {
  let lastIndex = -1;
  for (const char of chars) {
    const index = str.lastIndexOf(char);
    if (index > lastIndex) {
      lastIndex = index;
    }
  }
  return lastIndex;
}

// Translation service using a buffer
class TranslationService {
  private sourceTextProcessedLength: number = 0; // Tracks how much of the source text has been added to the buffer
  private textBuffer: string = ""; // Holds text waiting to be processed
  private fullTranslatedText: string = ""; // Accumulated translated text
  private isProcessing: boolean = false; // Flag to prevent concurrent processing
  private readonly MAX_CHUNK_SIZE = 128; // Max characters per API call
  private readonly CONTEXT_CHUNK_SIZE = 64; // Target size for chunks without sentence breaks

  constructor() {}

  /**
   * Resets the internal state of the translation service.
   */
  reset(): void {
    this.sourceTextProcessedLength = 0;
    this.textBuffer = "";
    this.fullTranslatedText = "";
    this.isProcessing = false; // Reset processing flag
    console.log("TranslationService state reset.");
  }

  /**
   * Adds new text to the buffer and triggers processing.
   * Returns the currently accumulated translated text without waiting for new processing.
   *
   * @param fullSourceText The entire source text received so far.
   * @param sourceLang The source language code.
   * @param targetLang The target language code.
   * @returns Promise<string> The accumulated translated text *up to the last completed translation*.
   */
  async translate(
    fullSourceText: string,
    sourceLang: string,
    targetLang: string
  ): Promise<string> {
    // Handle non-translation cases first
    if (
      sourceLang === targetLang ||
      (SPEECH_RECOGNITION_OPTIONS.debug && sourceLang === "auto")
    ) {
      // If languages are same, or debug mode skips auto-detect, return the full source text.
      // Clear any pending buffer/state as we are switching to direct pass-through.
      this.reset();
      this.fullTranslatedText = fullSourceText; // Update the final result directly
      return fullSourceText;
    }

    // Calculate the new portion of the text
    const newText = fullSourceText.substring(this.sourceTextProcessedLength);

    if (newText && newText.trim() !== "") {
      // Add new text to the buffer
      this.textBuffer += newText;
      // Update the processed length marker
      this.sourceTextProcessedLength = fullSourceText.length;

      // Trigger processing if not already running (don't await)
      await this.processBuffer(sourceLang, targetLang).catch((error) => {
        console.error("Error during background buffer processing:", error);
        // Reset processing flag in case of unhandled error in processBuffer's finally block
        this.isProcessing = false;
      });
    }

    // Return the translation accumulated so far
    return this.fullTranslatedText;
  }

  /**
   * Processes the text buffer, translating chunks asynchronously.
   */
  private async processBuffer(
    sourceLang: string,
    targetLang: string
  ): Promise<void> {
    if (this.isProcessing) {
      // Already processing, new text is in the buffer and will be picked up
      return;
    }

    this.isProcessing = true;
    console.log("Starting buffer processing...");

    try {
      while (true) {
        let chunkToSend = "";
        let chunkEndInBuffer = -1; // Position in textBuffer where the current chunk ends

        if (this.textBuffer.trim() === "") {
          // Buffer is effectively empty
          break;
        }

        // Define the search area (up to MAX_CHUNK_SIZE)
        const searchEnd = Math.min(this.MAX_CHUNK_SIZE, this.textBuffer.length);
        const potentialChunk = this.textBuffer.substring(0, searchEnd);

        // Find the last sentence boundary within the potential chunk
        const boundaryIndexInChunk = findLastIndexMultiple(
          potentialChunk,
          LIST_CHAR_SPLIT_SENTENCE_TRANSLATE
        );

        if (boundaryIndexInChunk !== -1) {
          // Found a boundary, translate up to it
          chunkEndInBuffer = boundaryIndexInChunk + 1;
          chunkToSend = this.textBuffer.substring(0, chunkEndInBuffer);
        } else {
          // No boundary found within MAX_CHUNK_SIZE
          // Check if the buffer is long enough to force a translation
          if (this.textBuffer.length >= this.MAX_CHUNK_SIZE) {
            // Buffer exceeds max size, force translation at CONTEXT_CHUNK_SIZE
            let forcedEnd = this.CONTEXT_CHUNK_SIZE;
            // Try to break at a space for better translation quality
            const lastSpaceIndex = this.textBuffer
              .substring(0, forcedEnd)
              .lastIndexOf(" ");
            // Break after space only if it's reasonably close to the forcedEnd
            if (
              lastSpaceIndex > 0 &&
              forcedEnd - lastSpaceIndex < forcedEnd / 2
            ) {
              chunkEndInBuffer = lastSpaceIndex + 1; // End after the space
            } else {
              chunkEndInBuffer = forcedEnd; // Force break if no suitable space found
            }
            chunkToSend = this.textBuffer.substring(0, chunkEndInBuffer);
          } else {
            // Buffer is shorter than MAX_CHUNK_SIZE and has no boundary.
            // Wait for more text.
            console.log(
              "Buffer too short or no boundary, waiting for more text. Buffer:",
              this.textBuffer
            );
            break; // Stop processing, wait for more text to be added
          }
        }

        // Check if we have a valid chunk to send
        if (chunkToSend && chunkToSend.trim()) {
          // Remove chunk from buffer *before* async call
          const currentChunk = chunkToSend; // Keep a copy
          this.textBuffer = this.textBuffer.substring(chunkEndInBuffer);
          console.log(
            `Processing chunk: "${currentChunk}". Remaining buffer: "${this.textBuffer}"`
          );

          try {
            let translatedChunk: string;
            if (SPEECH_RECOGNITION_OPTIONS.debug) {
              console.log(`[DEBUG] Mock Translating chunk: "${currentChunk}"`);
              translatedChunk = this.mockTranslationResult(
                currentChunk,
                sourceLang,
                targetLang
              );
            } else {
              console.log(`Calling API to translate chunk: "${currentChunk}"`);
              translatedChunk = await this.callTranslationApi(
                currentChunk,
                sourceLang,
                targetLang
              );
            }

            if (translatedChunk) {
              const separator = this.fullTranslatedText.length > 0 ? " " : "";
              translatedChunk = translatedChunk.trim(); // Trim API result
              // Adjust punctuation only if we broke at a natural sentence boundary
              if (translatedChunk.length > 0) {
                if (boundaryIndexInChunk !== -1) {
                  const lastChar = translatedChunk[translatedChunk.length - 1];
                  // If the translation doesn't end with a boundary char, add the original one.
                  if (!LIST_CHAR_SPLIT_SENTENCE_TRANSLATE.includes(lastChar)) {
                    translatedChunk += potentialChunk[boundaryIndexInChunk];
                  }
                }
              }
              this.fullTranslatedText += separator + translatedChunk;
            } else {
              console.warn(
                "Translation returned empty for chunk:",
                currentChunk
              );
              // Chunk is already removed from buffer, effectively discarded
            }
          } catch (error) {
            console.error("Error translating chunk:", currentChunk, error);
            // Chunk is already removed from buffer. Decide if retry logic is needed.
            // For now, the chunk is discarded on error.
          }
        } else if (chunkEndInBuffer > 0) {
          // Invalid chunk (e.g., whitespace only), but we determined a boundary. Remove it.
          console.log(`Removing whitespace chunk. Length: ${chunkEndInBuffer}`);
          this.textBuffer = this.textBuffer.substring(chunkEndInBuffer);
        } else {
          // Should not happen if chunking logic is correct and buffer isn't empty,
          // but acts as a safety break from the loop.
          console.warn(
            "Breaking buffer processing loop due to unexpected state (no chunk determined). Buffer:",
            this.textBuffer
          );
          break;
        }
      } // end while
    } finally {
      this.isProcessing = false;
      console.log("Buffer processing finished.");
    }
  }

  // --- Private Helper Methods ---

  // Actual translation API call (no changes needed)
  private async callTranslationApi(
    text: string,
    sourceLang: string,
    targetLang: string
  ): Promise<string> {
    const endpoint = API_CONFIG.translation.endpoint;
    const payload = {
      text: text.trim(),
      base_language: sourceLang, // API expects 'base_language'
      target_language: targetLang, // API expects 'target_language'
    };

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
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      const result = await response.json();

      // Check response structure based on example
      if (result.status === "success" && result.data?.translated) {
        return result.data.translated;
      } else {
        console.error(
          "Translation API did not return success or expected data format:",
          result
        );
        throw new Error(result.message || result.error || "API request failed");
      }
    } catch (error) {
      console.error("Error calling Translation API:", error);
      // Depending on requirements, you might want to:
      // - return an empty string
      // - return the original text
      // - re-throw the error
      // Returning empty string for progressive translation to avoid inserting original text
      return "";
    }
  }

  // Generate mock translation (no changes needed)
  private mockTranslationResult(
    text: string,
    sourceLang: string,
    targetLang: string
  ): string {
    if (!text || text.trim() === "") {
      return "";
    }
    if (sourceLang === targetLang || sourceLang === "auto") {
      return text;
    }

    // Simple mock translations for demonstration
    const mockTranslations: Record<string, Record<string, string>> = {
      en: {
        vi: `[mock-vi] ${text}`,
        es: `[mock-es] ${text}`,
        fr: `[mock-fr] ${text}`,
        de: `[mock-de] ${text}`,
        ja: `[mock-ja] ${text}`,
        ko: `[mock-ko] ${text}`,
        zh: `[mock-zh] ${text}`,
      },
      vi: {
        en: `[mock-en] ${text}`,
        es: `[mock-es] ${text}`,
        fr: `[mock-fr] ${text}`,
      },
      es: {
        en: `[mock-en] ${text}`,
        vi: `[mock-vi] ${text}`,
        fr: `[mock-fr] ${text}`,
      },
      // Add more mocks as needed
    };

    if (mockTranslations[sourceLang]?.[targetLang]) {
      return mockTranslations[sourceLang][targetLang];
    }

    // Fallback mock
    return `[mock-${targetLang}] ${text}`;
  }
}

export default TranslationService;
