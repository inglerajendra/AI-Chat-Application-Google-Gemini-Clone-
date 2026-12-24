import { useCallback, useEffect, useRef, useState } from "react";

function getSpeechRecognitionConstructor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function mapSpeechError(errorCode) {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied. Allow microphone access in your browser settings and try again.";
    case "audio-capture":
      return "No microphone was found or it is unavailable. Check your audio input device.";
    case "no-speech":
      return "No speech was detected. Please speak clearly and try again.";
    case "network":
      return "Speech recognition encountered a network error. Check your connection and try again.";
    case "language-not-supported":
      return "The selected speech recognition language is not supported by your browser.";
    case "aborted":
      return "";
    default:
      return "Voice recognition stopped unexpectedly. Please try again.";
  }
}

export function useSpeechRecognition({ onFinalTranscript } = {}) {
  const [isSupported] = useState(() =>
    Boolean(getSpeechRecognitionConstructor())
  );
  const [isListening, setIsListening] = useState(false);
  const [language, setLanguage] = useState("en-US");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [error, setError] = useState("");

  const recognitionRef = useRef(null);
  const shouldBeListeningRef = useRef(false);
  const onFinalTranscriptRef = useRef(onFinalTranscript);
  onFinalTranscriptRef.current = onFinalTranscript;

  const stopListening = useCallback(() => {
    shouldBeListeningRef.current = false;
    setInterimTranscript("");

    const instance = recognitionRef.current;
    if (instance) {
      recognitionRef.current = null;
      try {
        instance.stop();
      } catch {
        // Ignore if already stopped
      }
    }
    setIsListening(false);
  }, []);

  const clearError = useCallback(() => {
    setError("");
  }, []);

  const startListening = useCallback(
    (overrideLang) => {
      const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
      if (!SpeechRecognitionCtor) {
        setError(
          "Voice input is not supported in this browser. Try Chrome or Edge."
        );
        return false;
      }

      if (recognitionRef.current) {
        stopListening();
      }

      setError("");
      setInterimTranscript("");

      const recognition = new SpeechRecognitionCtor();
      recognition.lang = overrideLang || language;
      recognition.continuous = true;
      recognition.interimResults = true;

      recognition.onstart = () => {
        if (recognitionRef.current !== recognition) return;
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition) return;
        let finalChunk = "";
        let interimChunk = "";

        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result?.[0]?.transcript || "";
          if (result.isFinal) {
            finalChunk += transcript;
          } else {
            interimChunk += transcript;
          }
        }

        if (finalChunk.trim() && onFinalTranscriptRef.current) {
          onFinalTranscriptRef.current(finalChunk.trim());
        }
        setInterimTranscript(interimChunk.trim());
      };

      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        const message = mapSpeechError(event.error);
        if (message) {
          setError(message);
        }
        shouldBeListeningRef.current = false;
        recognitionRef.current = null;
        setInterimTranscript("");
        setIsListening(false);
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        recognitionRef.current = null;
        shouldBeListeningRef.current = false;
        setInterimTranscript("");
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      shouldBeListeningRef.current = true;

      try {
        recognition.start();
        return true;
      } catch (err) {
        recognitionRef.current = null;
        shouldBeListeningRef.current = false;
        setIsListening(false);
        setError(
          err?.message ||
            "Could not start voice recognition. Please check microphone permissions."
        );
        return false;
      }
    },
    [language, stopListening]
  );

  const toggleListening = useCallback(() => {
    if (isListening || shouldBeListeningRef.current) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const changeLanguage = useCallback(
    (nextLang) => {
      setLanguage(nextLang);
      if (isListening || shouldBeListeningRef.current) {
        stopListening();
        startListening(nextLang);
      }
    },
    [isListening, startListening, stopListening]
  );

  useEffect(() => {
    return () => {
      shouldBeListeningRef.current = false;
      const instance = recognitionRef.current;
      if (instance) {
        recognitionRef.current = null;
        try {
          instance.abort();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  return {
    isSupported,
    isListening,
    language,
    setLanguage: changeLanguage,
    interimTranscript,
    error,
    clearError,
    startListening,
    stopListening,
    toggleListening,
  };
}
