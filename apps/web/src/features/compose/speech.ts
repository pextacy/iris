/**
 * Web Speech API voice input (SpeechRecognition / webkitSpeechRecognition), when the browser has it.
 * Typed locally because the DOM lib does not ship these types everywhere.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Lang } from "@iris/core";

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResult };
}
interface RecognitionErrorEvent {
  readonly error: string;
}
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  const g = globalThis as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
}

export type SpeechError = "denied" | "network" | "no-speech" | "failed";

export interface SpeechState {
  supported: boolean;
  listening: boolean;
  /** Text not yet final (shown greyed while speaking). */
  interim: string;
  error: SpeechError | null;
  start: () => void;
  stop: () => void;
}

/**
 * @param onFinal called with each final transcript chunk; the caller appends it to the message.
 */
export function useSpeechInput(lang: Lang, onFinal: (text: string) => void): SpeechState {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<SpeechError | null>(null);
  const recRef = useRef<Recognition | null>(null);
  const onFinalRef = useRef(onFinal);
  onFinalRef.current = onFinal;
  const supported = recognitionCtor() !== null;

  const stop = useCallback(() => {
    try {
      recRef.current?.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    try {
      recRef.current?.abort();
    } catch {
      /* ignore */
    }
    setError(null);
    setInterim("");
    let rec: Recognition;
    try {
      rec = new Ctor();
    } catch {
      setError("failed");
      return;
    }
    rec.lang = lang === "tr" ? "tr-TR" : "en-US";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        const text = r && r.length > 0 ? (r[0]?.transcript ?? "") : "";
        if (r?.isFinal) {
          if (text.trim()) onFinalRef.current(text.trim());
        } else pending += text;
      }
      setInterim(pending);
    };
    rec.onerror = (e) => {
      const code = e.error;
      if (code === "aborted") return;
      setError(
        code === "not-allowed" || code === "service-not-allowed"
          ? "denied"
          : code === "network" || code === "language-not-supported"
            ? "network"
            : code === "no-speech"
              ? "no-speech"
              : "failed",
      );
    };
    rec.onend = () => {
      // An aborted earlier session ends asynchronously; it must not flip a newer session to "not listening".
      if (recRef.current !== rec) return;
      recRef.current = null;
      setListening(false);
      setInterim("");
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setError("failed");
      recRef.current = null;
    }
  }, [lang]);

  useEffect(
    () => () => {
      try {
        recRef.current?.abort();
      } catch {
        /* ignore */
      }
    },
    [],
  );

  return { supported, listening, interim, error, start, stop };
}
