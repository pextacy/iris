import { describe, expect, it } from "vitest";
import {
  buildIndex,
  guardAnswer,
  isNotInGuide,
  MIN_QUOTE_CHARS,
  NOT_IN_GUIDE,
  search,
  type GuidePack,
  type RetrievalHit,
} from "@iris/core";
import trPackJson from "../guides/tr/pack.json";
import enPackJson from "../guides/en/pack.json";

const trPack = trPackJson as unknown as GuidePack;
const enPack = enPackJson as unknown as GuidePack;
const hitsFor = (pack: GuidePack, q: string): RetrievalHit[] => search(buildIndex(pack), q);

const gasTr = hitsFor(trPack, "Gaz kokusu alırsam ne yapmalıyım?");
const gasEn = hitsFor(enPack, "What should I do if I smell gas?");

describe("answer guard", () => {
  it("fixed not-in-guide strings", () => {
    expect(NOT_IN_GUIDE.tr).toBe("Bu rehberde yok — 112'yi arayın");
    expect(NOT_IN_GUIDE.en).toBe("Not in the guide — call 112");
    expect(MIN_QUOTE_CHARS).toBe(20);
  });

  it("passes an answer that quotes a retrieved passage verbatim", () => {
    const p = gasTr[0]!.passage.text;
    const answer = p.slice(0, 60).trim();
    const r = guardAnswer(answer, gasTr);
    expect(r.quoted).toBe(true);
    expect(r.answer).toBe(answer);
    expect(r.fallbackPassages.map((x) => x.id)).toEqual(gasTr.map((h) => h.passage.id));
  });

  it("passes when the quote is embedded in model prose with different whitespace", () => {
    const words = gasEn[0]!.passage.text.split(" ").slice(0, 8);
    const answer = `According to the guide:\n${words.slice(0, 4).join(" ")}\n  ${words.slice(4).join("   ")}.`;
    expect(guardAnswer(answer, gasEn).quoted).toBe(true);
  });

  it("replaces an unquoted (paraphrased / invented) answer with the passages", () => {
    const r = guardAnswer("Just light a candle and stay inside, gas is harmless.", gasEn);
    expect(r.answer).toBeNull();
    expect(r.quoted).toBe(false);
    expect(r.fallbackPassages.length).toBe(gasEn.length);
    expect(r.fallbackPassages[0]!.id).toBe(gasEn[0]!.passage.id);
  });

  it("a 19-char quote is not enough, 20 chars is", () => {
    const p = gasTr[0]!.passage.text;
    const start = p.search(/[A-Za-zÇĞİÖŞÜçğıöşü]/);
    const q19 = p.slice(start, start + 19);
    const q20 = p.slice(start, start + 20);
    expect(guardAnswer(`xx ${q19} yy`, gasTr).quoted).toBe(false);
    expect(guardAnswer(`xx ${q20} yy`, gasTr).quoted).toBe(true);
  });

  it("is case sensitive (exact substring only)", () => {
    const quote = gasEn[0]!.passage.text.slice(0, 40);
    expect(guardAnswer(quote.toUpperCase(), gasEn).quoted).toBe(quote === quote.toUpperCase());
  });

  it("does not accept quotes of passages that were not retrieved", () => {
    const other = enPack.passages.find((p) => !gasEn.some((h) => h.passage.id === p.id) && p.text.length > 60)!;
    expect(guardAnswer(other.text.slice(0, 60), gasEn).answer).toBeNull();
  });

  it("whitespace/punctuation-only windows do not count as a quote", () => {
    const hits: RetrievalHit[] = [
      { passage: { id: "p", sourceId: "s", section: "", text: "a" + " ".repeat(10) + "-".repeat(15) + "b" }, score: 3 },
    ];
    expect(guardAnswer("-".repeat(30), hits).quoted).toBe(false);
  });

  it("no hits -> null answer and no passages (caller shows NOT_IN_GUIDE)", () => {
    expect(guardAnswer("anything at all, even a long answer", [])).toEqual({
      answer: null,
      quoted: false,
      fallbackPassages: [],
    });
  });

  it("not-in-guide answers pass through unquoted", () => {
    const r = guardAnswer(`  ${NOT_IN_GUIDE.tr}\n`, gasTr);
    expect(r.answer).toBe(NOT_IN_GUIDE.tr);
    expect(r.quoted).toBe(false);
    expect(isNotInGuide("Not in the guide —   call 112")).toBe(true);
    expect(isNotInGuide("Not in the guide - call 112")).toBe(false);
  });

  it("empty / non-string answers fall back to passages; never throws on junk", () => {
    expect(guardAnswer("", gasTr).answer).toBeNull();
    expect(guardAnswer(undefined as unknown as string, gasTr).answer).toBeNull();
    expect(() => guardAnswer("x", null as unknown as RetrievalHit[])).not.toThrow();
    expect(() => guardAnswer("x", [null, { passage: null }] as unknown as RetrievalHit[])).not.toThrow();
  });

  it("minQuote can only raise the bar", () => {
    const quote = gasTr[0]!.passage.text.slice(0, 25);
    expect(guardAnswer(quote, gasTr, { minQuote: 5 }).quoted).toBe(true);
    expect(guardAnswer(quote, gasTr, { minQuote: 30 }).quoted).toBe(false);
  });

  it("dedupes fallback passages by id", () => {
    const h = gasTr[0]!;
    expect(guardAnswer("nope", [h, h, h]).fallbackPassages).toHaveLength(1);
  });
});
