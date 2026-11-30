import { describe, expect, it } from "vitest";
import {
  analyze,
  BM25_B,
  BM25_K1,
  buildIndex,
  DEFAULT_MIN_COVERAGE,
  DEFAULT_MIN_MATCHED_TERMS,
  DEFAULT_THRESHOLD,
  DEFAULT_TOP_K,
  passesRelevanceGuard,
  unknownTermIdf,
  search,
  tokenize,
  type GuidePack,
  type Passage,
} from "@iris/core";
import trPackJson from "../guides/tr/pack.json";
import enPackJson from "../guides/en/pack.json";
import remoteConfig from "../spec/remote-config.json";

const trPack = trPackJson as unknown as GuidePack;
const enPack = enPackJson as unknown as GuidePack;
const trIndex = buildIndex(trPack);
const enIndex = buildIndex(enPack);
const threshold = remoteConfig.retrieval_threshold;
const topK = remoteConfig.retrieval_top_k;
const minMatchedTerms = remoteConfig.retrieval_min_matched_terms;
const minCoverage = remoteConfig.retrieval_min_coverage;
const opts = { threshold, topK, minMatchedTerms, minCoverage };

const top = (index: ReturnType<typeof buildIndex>, q: string): string | undefined => search(index, q, opts)[0]?.passage.id;
const sectionOf = (index: ReturnType<typeof buildIndex>, q: string): string =>
  (search(index, q, opts)[0]?.passage.section ?? "").toLowerCase();

describe("guide packs", () => {
  it.each([
    ["tr", trPack],
    ["en", enPack],
  ] as const)("%s pack is well formed (passages <= 600 chars, sources resolve, unique ids)", (lang, pack) => {
    expect(pack.lang).toBe(lang);
    expect(pack.passages.length).toBeGreaterThan(10);
    const sourceIds = new Set(pack.sources.map((s) => s.id));
    const ids = new Set<string>();
    for (const p of pack.passages) {
      expect(p.text.length).toBeLessThanOrEqual(600);
      expect(sourceIds.has(p.sourceId)).toBe(true);
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
    }
  });

  it("remote config defaults match the core constants", () => {
    expect(DEFAULT_TOP_K).toBe(remoteConfig.retrieval_top_k);
    expect(DEFAULT_THRESHOLD).toBe(remoteConfig.retrieval_threshold);
    expect(DEFAULT_MIN_MATCHED_TERMS).toBe(remoteConfig.retrieval_min_matched_terms);
    expect(DEFAULT_MIN_COVERAGE).toBe(remoteConfig.retrieval_min_coverage);
    expect(remoteConfig.guides_version).toBe(trPack.version);
    expect(remoteConfig.guides_version).toBe(enPack.version);
    expect(BM25_K1).toBe(1.2);
    expect(BM25_B).toBe(0.75);
  });
});

describe("tokenizer", () => {
  it("folds Turkish letters, lowercases and strips punctuation", () => {
    expect(tokenize("İSTANBUL'da ŞİDDETLİ, çığlık! Ilık ışık?")).toEqual([
      "istanbul",
      "da",
      "siddetli",
      "ciglik",
      "ilik",
      "isik",
    ]);
  });

  it("analyze drops stop words and stems Turkish by 5-char prefix", () => {
    expect(analyze("Gaz kokusu alırsam ne yapmalıyım?", "tr")).toEqual(["gaz", "kokus", "alirs"]);
    expect(analyze("What should I do if I smell gas?", "en")).toEqual(["smell", "gas"]);
  });

  it("keeps 'su' (water) even though 'şu' folds to it", () => {
    expect(analyze("su", "tr")).toEqual(["su"]);
  });
});

describe("BM25 ranking on the real packs", () => {
  it("TR gas smell question ranks a gas passage top", () => {
    const hits = search(trIndex, "Gaz kokusu alırsam ne yapmalıyım?", opts);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.passage.id).toBe("tr-afad-026");
    expect(hits[0]!.passage.section.toLowerCase()).toContain("gaz kokusu");
    expect(hits[0]!.source?.publisher).toBeTruthy();
    expect(hits[0]!.matchedTerms).toEqual(expect.arrayContaining(["gaz", "kokus"]));
  });

  it("TR query without diacritics finds the same passage", () => {
    expect(top(trIndex, "gaz kokusu alirsam ne yapmaliyim")).toBe("tr-afad-026");
  });

  it("EN gas smell question ranks a gas passage top", () => {
    const hits = search(enIndex, "What should I do if I smell gas?", opts);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.passage.text.toLowerCase()).toContain("smell gas");
  });

  it("EN drop cover hold on ranks the drop/cover/hold passage top", () => {
    const hits = search(enIndex, "drop cover hold on", opts);
    expect(hits[0]!.passage.section.toLowerCase()).toContain("drop, cover, hold on");
    expect(hits.filter((h) => h.passage.section.toLowerCase().includes("drop, cover, hold on")).length).toBeGreaterThanOrEqual(2);
  });

  it("trapped questions land on trapped/rubble sections", () => {
    expect(sectionOf(trIndex, "Enkaz altında mahsur kaldım ne yapmalıyım")).toMatch(/mahsur|enkaz|yıkıntı/);
    const en = search(enIndex, "trapped under debris", opts);
    expect(en.length).toBeGreaterThan(0);
    expect(en.map((h) => h.passage.text.toLowerCase()).join(" ")).toMatch(/trapped|debris/);
  });

  it("returns at most topK hits sorted by score desc, all >= threshold", () => {
    for (const [index, q] of [
      [trIndex, "deprem sırasında ne yapmalıyım"],
      [enIndex, "earthquake shaking what to do"],
    ] as const) {
      const hits = search(index, q, opts);
      expect(hits.length).toBeLessThanOrEqual(topK);
      for (let i = 0; i < hits.length; i++) {
        expect(hits[i]!.score).toBeGreaterThanOrEqual(threshold);
        if (i > 0) expect(hits[i - 1]!.score).toBeGreaterThanOrEqual(hits[i]!.score);
      }
    }
  });

  it("is deterministic and duplicated query words count once", () => {
    const a = search(trIndex, "gaz kokusu", opts);
    const b = search(trIndex, "gaz gaz gaz kokusu kokusu", opts);
    expect(b.map((h) => [h.passage.id, h.score])).toEqual(a.map((h) => [h.passage.id, h.score]));
  });

  it("topK option is respected, 0 returns nothing", () => {
    expect(search(trIndex, "deprem", { threshold: 0, topK: 1 })).toHaveLength(1);
    expect(search(trIndex, "deprem", { threshold: 0, topK: 0 })).toHaveLength(0);
    expect(search(trIndex, "deprem", { threshold: 0, topK: 5 }).length).toBeLessThanOrEqual(5);
  });
});

describe("threshold -> not in guide", () => {
  it.each(["Bitcoin fiyatı nedir?", "Futbol maçı skoru", "Ankara'da kebap nerede yenir"])("TR off-topic: %s", (q) => {
    expect(search(trIndex, q, opts)).toEqual([]);
  });

  it.each(["What is the capital of France?", "bitcoin price"])("EN off-topic: %s", (q) => {
    expect(search(enIndex, q, opts)).toEqual([]);
  });

  it("empty, punctuation-only and stop-word-only queries return nothing", () => {
    for (const q of ["", "   ", "?!...", "ne nedir nasıl"]) expect(search(trIndex, q, opts)).toEqual([]);
    for (const q of ["what should I do", "the"]) expect(search(enIndex, q, opts)).toEqual([]);
  });

  it("a very high threshold rejects even a strong match; a low one keeps it", () => {
    const q = "Gaz kokusu alırsam ne yapmalıyım?";
    const best = search(trIndex, q, { threshold: 0, topK: 1 })[0]!.score;
    expect(search(trIndex, q, { threshold: best + 0.001 })).toEqual([]);
    expect(search(trIndex, q, { threshold: best })[0]!.passage.id).toBe("tr-afad-026");
  });

  it("non-finite threshold falls back to the default", () => {
    const q = "gaz kokusu";
    expect(search(trIndex, q, { threshold: Number.NaN })).toEqual(search(trIndex, q, { threshold: DEFAULT_THRESHOLD }));
  });
});

describe("BM25 math on a tiny corpus", () => {
  const passages: Passage[] = [
    { id: "a", sourceId: "s", section: "", text: "apple banana" },
    { id: "b", sourceId: "s", section: "", text: "apple apple cherry dates" },
    { id: "c", sourceId: "s", section: "", text: "cherry" },
  ];
  const idx = buildIndex(passages, { lang: "en" });

  it("matches the textbook formula", () => {
    const n = 3;
    const avgdl = (2 + 4 + 1) / 3;
    const idf = (df: number) => Math.log(1 + (n - df + 0.5) / (df + 0.5));
    const term = (f: number, dl: number, df: number) =>
      (idf(df) * (f * (BM25_K1 + 1))) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgdl));
    const hits = search(idx, "apple", { threshold: 0 });
    const byId = Object.fromEntries(hits.map((h) => [h.passage.id, h.score]));
    expect(byId.a).toBeCloseTo(term(1, 2, 2), 12);
    expect(byId.b).toBeCloseTo(term(2, 4, 2), 12);
    expect(byId.c).toBeUndefined();
  });

  it("ties break by passage id ascending", () => {
    const tie = buildIndex(
      [
        { id: "z", sourceId: "s", section: "", text: "water" },
        { id: "m", sourceId: "s", section: "", text: "water" },
      ],
      { lang: "en" },
    );
    expect(search(tie, "water", { threshold: 0 }).map((h) => h.passage.id)).toEqual(["m", "z"]);
  });

  it("empty index returns nothing", () => {
    expect(search(buildIndex([]), "anything", { threshold: 0 })).toEqual([]);
  });
});

/*
 * Relevance guard corpus. The SAME lists (queries and expected hit ids) live in
 * apps/android/core/src/test/kotlin/app/iris/core/retrieval/RetrievalTest.kt and
 * apps/ios/IrisCore/Tests/IrisCoreTests/RetrievalTests.swift, so all three platforms must return identical
 * results. Expected ids were checked by hand against the passage sections (gas -> gas passages, trapped ->
 * rubble/trapped, aftershock -> aftershocks, go bag -> kit, bleeding -> first aid, ...).
 */
const ON_TOPIC: ReadonlyArray<readonly ["tr" | "en", string, readonly string[]]> = [
  ["tr", "Gaz kokusu alırsam ne yapmalıyım?", ["tr-afad-026", "tr-afad-027", "tr-kizilay-001"]],
  ["tr", "Evde gaz kokusu var", ["tr-afad-026", "tr-afad-027", "tr-kizilay-001"]],
  ["tr", "Enkaz altında mahsur kaldım ne yapmalıyım", ["tr-afad-034", "tr-afad-033", "tr-afad-035"]],
  ["tr", "Göçük altında kaldım", ["tr-afad-034", "tr-afad-033", "tr-afad-035"]],
  ["tr", "Artçı depremler olacak mı?", ["tr-afad-036"]],
  ["tr", "Artçı sarsıntı", ["tr-afad-036", "tr-afad-003", "tr-afad-017"]],
  ["tr", "Deprem çantasına ne koymalıyım?", ["tr-afad-044", "tr-afad-037", "tr-afad-038"]],
  ["tr", "Deprem çantası nerede durmalı", ["tr-afad-038", "tr-afad-012", "tr-afad-037"]],
  ["tr", "Kanama nasıl durdurulur?", ["tr-kizilay-012", "tr-kizilay-007", "tr-kizilay-009"]],
  ["tr", "Yaralının kanaması durmuyor", ["tr-kizilay-008", "tr-kizilay-012", "tr-kizilay-007"]],
  ["tr", "Burun kanaması", ["tr-kizilay-013", "tr-kizilay-006", "tr-kizilay-005"]],
  ["tr", "Turnike ne zaman uygulanır", ["tr-kizilay-007", "tr-kizilay-005", "tr-afad-047"]],
  ["tr", "Kırık kemik ilk yardım", ["tr-kizilay-011", "tr-kizilay-008", "tr-kizilay-006"]],
  ["tr", "Şok belirtileri", ["tr-kizilay-009", "tr-kizilay-010", "tr-afad-048"]],
  ["tr", "Deprem anında araç kullanıyorsam", ["tr-afad-012", "tr-afad-013", "tr-afad-023"]],
  ["tr", "Toplanma alanı nedir", ["tr-afad-023", "tr-afad-051", "tr-afad-050"]],
  ["tr", "Yangın anında ne yapmalıyım", ["tr-afad-028", "tr-afad-029", "tr-afad-030"]],
  ["tr", "Kıyafetim tutuşursa", ["tr-afad-030", "tr-afad-033"]],
  ["tr", "Yangın söndürme tüpü nasıl kullanılır", ["tr-afad-031", "tr-afad-004", "tr-afad-028"]],
  ["tr", "Telefonla aramak yerine SMS", ["tr-afad-053", "tr-afad-056", "tr-afad-033"]],
  ["tr", "Aile afet planı nasıl hazırlanır", ["tr-afad-047", "tr-afad-045", "tr-afad-048"]],
  ["tr", "Çök kapan tutun", ["tr-afad-049", "tr-afad-008", "tr-afad-001"]],
  ["tr", "Asansördeyken deprem olursa", ["tr-afad-006", "tr-afad-004", "tr-afad-008"]],
  ["tr", "Binayı ne zaman terk etmeliyim", ["tr-afad-017", "tr-afad-026", "tr-afad-027"]],
  ["tr", "Eşyaları sabitlemek", ["tr-afad-058", "tr-afad-001", "tr-afad-006"]],
  ["tr", "Metrodayken deprem", ["tr-afad-015"]],
  ["tr", "Yanık tedavisi", ["tr-afad-030", "tr-afad-029"]],
  ["tr", "DEPREM CANTASINA NE KOYMALIYIM", ["tr-afad-044", "tr-afad-037", "tr-afad-038"]],
  ["tr", "Deprem sırasında bina içindeysem ne yapmalıyım?", ["tr-afad-001", "tr-afad-002", "tr-afad-010"]],
  ["tr", "burun kanaması nasıl durdurulur", ["tr-kizilay-013", "tr-kizilay-012", "tr-kizilay-007"]],
  ["en", "What should I do if I smell gas?", ["en-ready-019", "en-cdc-008", "en-ready-020"]],
  ["en", "gas leak", ["en-cdc-008", "en-ready-018", "en-cdc-001"]],
  ["en", "I am trapped under rubble", ["en-ready-010", "en-cdc-004", "en-cdc-019"]],
  ["en", "trapped under debris", ["en-ready-010", "en-ready-014", "en-cdc-004"]],
  ["en", "Will there be aftershocks?", ["en-ready-009", "en-cdc-002"]],
  ["en", "aftershock", ["en-ready-009", "en-cdc-002"]],
  ["en", "What goes in a go bag?", ["en-ready-042", "en-ready-040"]],
  ["en", "emergency kit checklist", ["en-ready-038", "en-ready-046", "en-ready-044"]],
  ["en", "How do I stop bleeding?", ["en-cdc-018", "en-cdc-017", "en-ready-029"]],
  ["en", "first aid bleeding", ["en-cdc-017", "en-cdc-018", "en-ready-023"]],
  ["en", "How to clean a wound", ["en-cdc-018", "en-cdc-020", "en-cdc-019"]],
  ["en", "drop cover hold on", ["en-ready-003", "en-ready-005", "en-ready-009"]],
  ["en", "I use a wheelchair, what do I do in an earthquake", ["en-ready-007", "en-ready-010", "en-ready-013"]],
  ["en", "tsunami warning after earthquake", ["en-cdc-003", "en-ready-011", "en-cdc-002"]],
  ["en", "carbon monoxide generator", ["en-cdc-010", "en-ready-051", "en-ready-033"]],
  ["en", "Is tap water safe to drink after an earthquake?", ["en-cdc-013", "en-ready-021", "en-cdc-001"]],
  ["en", "how to shut off the gas", ["en-ready-020", "en-ready-018", "en-ready-022"]],
  ["en", "my clothes are on fire", ["en-ready-029", "en-ready-025", "en-ready-024"]],
  ["en", "text or call after disaster", ["en-ready-013", "en-ready-048", "en-cdc-006"]],
  ["en", "signs of sepsis", ["en-cdc-022", "en-ready-015", "en-cdc-003"]],
  ["en", "power line down", ["en-ready-008", "en-cdc-015", "en-cdc-001"]],
  ["en", "is food in the fridge safe after power outage", ["en-cdc-012", "en-ready-052", "en-ready-013"]],
  ["en", "how to use fire extinguisher", ["en-ready-024", "en-cdc-009", "en-ready-042"]],
  ["en", "family emergency plan", ["en-ready-046", "en-ready-016", "en-ready-045"]],
  ["en", "Is my building safe to enter", ["en-cdc-014", "en-ready-008", "en-ready-031"]],
  ["en", "Are there aftershocks after an earthquake", ["en-cdc-002", "en-ready-009", "en-cdc-001"]],
  ["en", "should I go into a damaged building", ["en-ready-008", "en-cdc-014", "en-cdc-001"]],
  ["en", "wheelchair during earthquake", ["en-ready-007", "en-ready-015", "en-ready-001"]],
  ["en", "I am hurt", ["en-cdc-005", "en-ready-012"]],
];
const OFF_TOPIC: ReadonlyArray<readonly ["tr" | "en", string]> = [
  ["tr", "Yarın hava nasıl olacak?"],
  ["tr", "Bitcoin fiyatı"],
  ["tr", "Bitcoin fiyatı nedir?"],
  ["tr", "Futbol maçı skoru"],
  ["tr", "Ankara'da kebap nerede yenir"],
  ["tr", "Dolar kuru kaç lira"],
  ["tr", "En iyi pizza tarifi"],
  ["tr", "Galatasaray maçı ne zaman"],
  ["tr", "Sınav sonuçları açıklandı mı"],
  ["tr", "İstanbul'da kira fiyatları"],
  ["tr", "Bugün hangi film var"],
  ["tr", "Seçim sonuçları"],
  ["tr", "Telefonumun şarjı neden çabuk bitiyor"],
  ["tr", "Araba lastiği nasıl değiştirilir"],
  ["tr", "Kahve nasıl demlenir"],
  ["tr", "Yeni iPhone ne zaman çıkacak"],
  ["tr", "Aşk şiiri yaz"],
  ["tr", "Matematik ödevi"],
  ["tr", "Kedi maması önerisi"],
  ["en", "best pizza recipe"],
  ["en", "bitcoin price"],
  ["en", "What is the capital of France?"],
  ["en", "Will it rain tomorrow?"],
  ["en", "football score last night"],
  ["en", "how to bake bread"],
  ["en", "stock market today"],
  ["en", "write me a poem"],
  ["en", "who won the election"],
  ["en", "best phone to buy"],
  ["en", "how to change a car tire"],
  ["en", "movie times tonight"],
  ["en", "translate hello to spanish"],
  ["en", "how to lose weight fast"],
  ["en", "cheap flights to paris"],
  ["en", "fix my wifi router"],
  ["en", "dog food recommendation"],
  ["en", "learn python programming"],
  ["en", "best coffee shop nearby"],
];

describe("relevance guard: on-topic corpus hits the right passages", () => {
  it("has >= 30 on-topic and >= 20 off-topic questions in both languages", () => {
    expect(ON_TOPIC.length).toBeGreaterThanOrEqual(30);
    expect(OFF_TOPIC.length).toBeGreaterThanOrEqual(20);
    for (const lang of ["tr", "en"]) {
      expect(ON_TOPIC.filter((c) => c[0] === lang).length).toBeGreaterThanOrEqual(15);
      expect(OFF_TOPIC.filter((c) => c[0] === lang).length).toBeGreaterThanOrEqual(10);
    }
  });

  it.each(ON_TOPIC)("%s: %s", (lang, q, expected) => {
    const index = lang === "tr" ? trIndex : enIndex;
    const hits = search(index, q, opts);
    expect(hits.map((h) => h.passage.id)).toEqual(expected);
    // Defaults (no Remote Config passed) give the same result.
    expect(search(index, q).map((h) => h.passage.id)).toEqual(expected);
    for (const h of hits) expect(h.score).toBeGreaterThanOrEqual(threshold);
  });

  it("headline topics land on their sections", () => {
    expect(sectionOf(trIndex, "Evde gaz kokusu var")).toContain("gaz kokusu");
    expect(sectionOf(enIndex, "gas leak")).toContain("gas");
    expect(sectionOf(enIndex, "I am trapped under rubble")).toContain("trapped");
    expect(sectionOf(trIndex, "Göçük altında kaldım")).toMatch(/mahsur|enkaz/);
    expect(sectionOf(enIndex, "Will there be aftershocks?")).toContain("aftershock");
    expect(sectionOf(trIndex, "Artçı sarsıntı")).toContain("artçı");
    expect(sectionOf(enIndex, "What goes in a go bag?")).toMatch(/supplies|kit/);
    expect(sectionOf(trIndex, "Deprem çantası nerede durmalı")).toContain("deprem çantası");
    expect(sectionOf(enIndex, "first aid bleeding")).toContain("first aid");
    expect(sectionOf(trIndex, "Burun kanaması")).toContain("burun kanaması");
  });
});

describe("relevance guard: off-topic corpus -> not in the guide", () => {
  it.each(OFF_TOPIC)("%s: %s", (lang, q) => {
    const index = lang === "tr" ? trIndex : enIndex;
    expect(search(index, q, opts)).toEqual([]);
    expect(search(index, q)).toEqual([]);
    // The guard alone rejects them: even with no score threshold nothing comes back.
    expect(search(index, q, { ...opts, threshold: 0 })).toEqual([]);
  });

  it("the guard is what rejects single stray-word matches that clear the BM25 threshold", () => {
    const loose = { ...opts, minMatchedTerms: 1 };
    expect(search(trIndex, "Yarın hava nasıl olacak?", loose).length).toBeGreaterThan(0);
    expect(search(enIndex, "best pizza recipe", loose).length).toBeGreaterThan(0);
    expect(search(trIndex, "Yarın hava nasıl olacak?", opts)).toEqual([]);
    expect(search(enIndex, "best pizza recipe", opts)).toEqual([]);
    expect(search(trIndex, "Bitcoin fiyatı", opts)).toEqual([]);
  });
});

describe("passesRelevanceGuard", () => {
  it("needs >= minMatched distinct terms OR >= minCoverage of the query terms (by count or idf weight)", () => {
    // (matchedCount, queryTermCount, matchedIdf, queryIdf, minMatched?, minCoverage?)
    expect(passesRelevanceGuard(2, 6, 1, 10)).toBe(true);
    expect(passesRelevanceGuard(1, 1, 1, 1)).toBe(true);
    expect(passesRelevanceGuard(1, 2, 1, 9)).toBe(true); // count coverage 0.5
    expect(passesRelevanceGuard(1, 3, 1, 3)).toBe(false); // 1/3 by count and by weight
    expect(passesRelevanceGuard(1, 3, 4, 7)).toBe(true); // rare matched term carries 4/7 of the weight
    expect(passesRelevanceGuard(1, 3, 4, 0)).toBe(false);
    expect(passesRelevanceGuard(0, 0, 0, 0)).toBe(false);
    expect(passesRelevanceGuard(0, 3, 0, 3, 0, 0)).toBe(false);
    expect(passesRelevanceGuard(1, 3, 1, 3, 1, 1)).toBe(true);
    expect(passesRelevanceGuard(2, 4, 2, 4, 3, 0.75)).toBe(false);
    expect(passesRelevanceGuard(3, 4, 3, 4, 3, 0.75)).toBe(true);
  });

  it("idf-weighted coverage keeps a rare guide term among common ones", () => {
    const q = "wheelchair during earthquake";
    const hit = search(enIndex, q, opts).find((h) => h.passage.id === "en-ready-007");
    expect(hit?.matchedTerms).toEqual(["wheelchair"]);
    const w = (t: string) => enIndex.idf.get(t) ?? unknownTermIdf(enIndex);
    const ratio = w("wheelchair") / (w("wheelchair") + w("during") + w("earthquake"));
    expect(ratio).toBeGreaterThanOrEqual(minCoverage);
    expect(unknownTermIdf(enIndex)).toBeCloseTo(Math.log(1 + (enPack.passages.length + 0.5) / 0.5), 12);
  });

  it("search options: stricter coverage rejects, non-finite values fall back to the defaults", () => {
    const q = "I am trapped under rubble"; // [trap, rubble]: 1 of 2 terms matched
    expect(search(enIndex, q, opts).length).toBeGreaterThan(0);
    expect(search(enIndex, q, { ...opts, minCoverage: 0.51 })).toEqual([]);
    expect(search(enIndex, q, { ...opts, minCoverage: Number.NaN, minMatchedTerms: Number.POSITIVE_INFINITY })).toEqual(
      search(enIndex, q, opts),
    );
    expect(search(enIndex, "gas leak", { ...opts, minMatchedTerms: 3, minCoverage: 1 }).length).toBeGreaterThan(0);
    expect(search(trIndex, "Evde gaz kokusu var", { ...opts, minMatchedTerms: 3, minCoverage: 1 })).toEqual([]);
  });

  it("filler words are stop words so they do not dilute coverage", () => {
    expect(analyze("I am trapped under rubble", "en")).toEqual(["trap", "rubble"]);
    expect(analyze("What goes in a go bag?", "en")).toEqual(["bag"]);
    expect(analyze("Turnike ne zaman uygulanır, var mı?", "tr")).toEqual(["turni", "uygul"]);
    // "olacak" stays: "Yarın hava nasıl olacak?" must keep three terms (1 of 3 matched -> rejected).
    expect(analyze("Yarın hava nasıl olacak?", "tr")).toEqual(["yarin", "hava", "olaca"]);
  });
});
