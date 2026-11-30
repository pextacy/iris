import { describe, expect, it } from "vitest";
import { firstSentences, MAX_EXPLAIN_SENTENCES } from "./answer";

describe("firstSentences (longer-explanation cut, parity with iOS/Android)", () => {
  it("keeps text with at most the limit unchanged", () => {
    expect(firstSentences("One. Two! Three?")).toBe("One. Two! Three?");
  });

  it("drops sentences after the limit without rewriting the kept ones", () => {
    const sentences = Array.from({ length: 11 }, (_, i) => `Sentence ${i + 1}.`);
    const out = firstSentences(sentences.join(" "));
    expect(out).toBe(sentences.slice(0, MAX_EXPLAIN_SENTENCES).join(" "));
  });

  it("treats closing quotes after the full stop as part of the sentence", () => {
    expect(firstSentences('Say "Drop." Then cover. Then hold on.', 2)).toBe('Say "Drop." Then cover.');
  });
});
