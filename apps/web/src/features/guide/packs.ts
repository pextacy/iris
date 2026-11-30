/**
 * Guide packs bundled with the app (guides/<lang>/pack.json) and their BM25 indexes.
 * Everything here is offline: the JSON is part of the build and precached by the service worker.
 */
import { buildIndex, type Bm25Index, type GuidePack, type GuideSource, type Lang, type Passage } from "@iris/core";
import trPack from "@guides/tr/pack.json";
import enPack from "@guides/en/pack.json";

export const PACKS: Readonly<Record<Lang, GuidePack>> = {
  tr: trPack as GuidePack,
  en: enPack as GuidePack,
};

const indexCache = new Map<Lang, Bm25Index>();

/** BM25 index for a language, built once on first use (a few ms). */
export function getIndex(lang: Lang): Bm25Index {
  let idx = indexCache.get(lang);
  if (!idx) {
    idx = buildIndex(PACKS[lang], { lang });
    indexCache.set(lang, idx);
  }
  return idx;
}

const sourceCache = new Map<Lang, Map<string, GuideSource>>();

export function getSource(lang: Lang, sourceId: string): GuideSource | undefined {
  let m = sourceCache.get(lang);
  if (!m) {
    m = new Map(PACKS[lang].sources.map((s) => [s.id, s]));
    sourceCache.set(lang, m);
  }
  return m.get(sourceId);
}

export interface GuideSection {
  title: string;
  passages: Passage[];
}

const sectionCache = new Map<Lang, GuideSection[]>();

/** Sections in pack order (first appearance), each with its passages in pack order. */
export function getSections(lang: Lang): GuideSection[] {
  let s = sectionCache.get(lang);
  if (!s) {
    const byTitle = new Map<string, GuideSection>();
    for (const p of PACKS[lang].passages) {
      let sec = byTitle.get(p.section);
      if (!sec) {
        sec = { title: p.section, passages: [] };
        byTitle.set(p.section, sec);
      }
      sec.passages.push(p);
    }
    s = [...byTitle.values()];
    sectionCache.set(lang, s);
  }
  return s;
}

/** Example questions per guide language (used as one-tap chips). */
export const EXAMPLE_QUESTIONS: Readonly<Record<Lang, readonly string[]>> = {
  tr: [
    "Gaz kokusu var, ne yapmalıyım?",
    "Deprem sırasında evdeysem ne yapmalıyım?",
    "Enkaz altında kaldım, ne yapmalıyım?",
    "Deprem çantasına neler koymalıyım?",
    "Dış kanama nasıl durdurulur?",
  ],
  en: [
    "I smell gas, what should I do?",
    "What should I do during an earthquake?",
    "What if I am trapped under debris?",
    "What goes in an emergency kit?",
    "How do I clean a wound?",
  ],
};
