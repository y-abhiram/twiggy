"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type SpeechResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((event: {
        results: ArrayLike<SpeechResult>;
        resultIndex: number;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type RecognitionConstructor = new () => Recognition;

export function useVoice(
  language: "en" | "hinglish",
  onTranscript: (text: string) => void,
  onError: (text: string) => void,
) {
  const [inputSupported, setInputSupported] = useState(false);
  const [outputSupported, setOutputSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState("");
  const constructor = useRef<RecognitionConstructor | null>(null);
  const recognition = useRef<Recognition | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const callbacks = useRef({ onTranscript, onError });
  callbacks.current = { onTranscript, onError };
  const reportError = useCallback((message: string) => {
    setError(message);
    callbacks.current.onError(message);
  }, []);
  const stopSpeaking = useCallback(() => {
    utterance.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window)
      window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);
  const stopListening = useCallback(() => {
    recognition.current?.stop();
    setListening(false);
  }, []);
  useEffect(() => {
    const browser = window as unknown as {
      SpeechRecognition?: RecognitionConstructor;
      webkitSpeechRecognition?: RecognitionConstructor;
    };
    constructor.current =
      browser.SpeechRecognition || browser.webkitSpeechRecognition || null;
    setInputSupported(!!constructor.current);
    setOutputSupported(
      "speechSynthesis" in window && "SpeechSynthesisUtterance" in window,
    );
    return () => {
      if (recognition.current) {
        recognition.current.onresult = null;
        recognition.current.onerror = null;
        recognition.current.onend = null;
        recognition.current.abort();
      }
      if (utterance.current && "speechSynthesis" in window)
        window.speechSynthesis.cancel();
    };
  }, []);
  const dictate = useCallback(() => {
    if (recognition.current) {
      stopListening();
      return;
    }
    if (!constructor.current) return;
    stopSpeaking();
    setError(null);
    setInterimTranscript("");
    let unfinished = "";
    const current = new constructor.current();
    current.lang = language === "hinglish" ? "hi-IN" : "en-IN";
    current.continuous = false;
    current.interimResults = true;
    current.onresult = (event) => {
      if (recognition.current !== current) return;
      const parts: string[] = [];
      const partial: string[] = [];
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal)
          parts.push(event.results[i][0].transcript);
        else partial.push(event.results[i][0].transcript);
      }
      unfinished = partial.join(" ").trim().slice(0, 4000);
      setInterimTranscript(unfinished);
      const text = parts.join(" ").trim().slice(0, 4000);
      if (text) callbacks.current.onTranscript(text);
    };
    current.onerror = (event) => {
      if (recognition.current !== current) return;
      if (event.error !== "aborted") {
        const messages: Record<string, string> = {
          "not-allowed":
            "Microphone access was denied. Allow it in your browser, or type your request.",
          "service-not-allowed":
            "Microphone access was denied. Allow it in your browser, or type your request.",
          "audio-capture":
            "No microphone is available. Check your connected microphone and system input settings, then try again.",
          "no-speech":
            "No speech was detected. Check your microphone, tap the mic and speak again.",
          network:
            "Your browser’s speech service could not connect. Check your internet connection or type your request.",
          "language-not-supported":
            "This voice language is unavailable in your browser. Try English or type your request.",
        };
        reportError(
          messages[event.error] ||
            "Dictation couldn’t finish. Try again or type your request.",
        );
      }
      unfinished = "";
      setInterimTranscript("");
      recognition.current = null;
      setListening(false);
    };
    current.onend = () => {
      if (recognition.current !== current) return;
      if (unfinished) callbacks.current.onTranscript(unfinished);
      setInterimTranscript("");
      recognition.current = null;
      setListening(false);
    };
    recognition.current = current;
    try {
      current.start();
      setListening(true);
    } catch {
      recognition.current = null;
      setListening(false);
      reportError("Dictation is unavailable. Please type your request.");
    }
  }, [language, stopListening, stopSpeaking, reportError]);
  const speak = useCallback(
    (text: string) => {
      if (
        !("speechSynthesis" in window) ||
        !("SpeechSynthesisUtterance" in window)
      )
        return;
      stopListening();
      stopSpeaking();
      setError(null);
      const current = new SpeechSynthesisUtterance(
        text.replaceAll("₹", " rupees ").slice(0, 2000),
      );
      current.lang = language === "hinglish" ? "hi-IN" : "en-IN";
      const voices = window.speechSynthesis.getVoices();
      const voice =
        voices.find((v) => v.lang === current.lang) ||
        voices.find((v) =>
          v.lang.startsWith(language === "hinglish" ? "hi" : "en"),
        );
      if (voice) current.voice = voice;
      current.rate = 0.98;
      current.onend = () => {
        if (utterance.current === current) {
          utterance.current = null;
          setSpeaking(false);
        }
      };
      current.onerror = (event) => {
        if (utterance.current !== current) return;
        utterance.current = null;
        setSpeaking(false);
        if (!["canceled", "interrupted"].includes(event.error))
          reportError(
            event.error === "not-allowed"
              ? "Your browser blocked playback. Tap Listen on the reply to start it."
              : "Spoken replies are unavailable right now. Check your browser voice and audio output settings, or read the reply on screen.",
          );
      };
      utterance.current = current;
      setSpeaking(true);
      window.speechSynthesis.speak(current);
    },
    [language, stopListening, stopSpeaking, reportError],
  );
  return {
    error,
    interimTranscript,
    inputSupported,
    outputSupported,
    listening,
    speaking,
    dictate,
    speak,
    stopSpeaking,
  };
}
