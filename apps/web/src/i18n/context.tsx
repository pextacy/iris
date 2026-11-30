import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { readLocal, STORAGE_KEYS, writeLocal } from "../firebase/storage.ts";
import { translator, type Lang, type Messages, type TFn } from "./core.ts";

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const I18nContext = createContext<I18nValue>({ lang: "tr", setLang: () => {} });

function initialLang(): Lang {
  const stored = readLocal(STORAGE_KEYS.lang);
  if (stored === "tr" || stored === "en") return stored;
  const nav = typeof navigator !== "undefined" ? navigator.language.toLowerCase() : "tr";
  return nav.startsWith("en") ? "en" : "tr";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    writeLocal(STORAGE_KEYS.lang, l);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Current UI language and setter. */
export function useLang(): I18nValue {
  return useContext(I18nContext);
}

/** Translator for one namespace. */
export function useT<K extends string>(messages: Messages<K>): TFn<K> {
  const { lang } = useLang();
  return useMemo(() => translator(messages, lang), [messages, lang]);
}
