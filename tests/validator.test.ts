import { describe, expect, it } from "vitest";
import {
  CODE_MAX_LENGTH,
  decodeStatus,
  encodeStatus,
  parseModelJson,
  validateStatusFields,
  type StatusFields,
  type ValidationResult,
} from "@iris/core";

const NOW = "2026-11-18T16:05:00Z";

function codes(r: ValidationResult): string[] {
  return r.errors.map((e) => e.code);
}
function fieldsOf(r: ValidationResult): string[] {
  return r.errors.map((e) => e.field);
}

/** The pipeline every platform uses for model output: parse -> validate -> encode. */
function modelToCode(text: string, opts?: { now?: string; geohash?: string | null }) {
  const parsed = parseModelJson(text);
  if (!parsed.ok) return { stage: "parse" as const, error: parsed.error };
  const v = validateStatusFields(parsed.value, opts);
  if (!v.ok || !v.fields) return { stage: "validate" as const, errors: v.errors };
  const enc = encodeStatus(v.fields);
  return { stage: "encode" as const, enc };
}

// ---------------------------------------------------------------------------
// validateStatusFields
// ---------------------------------------------------------------------------

describe("validateStatusFields: valid input", () => {
  it("accepts a full model object and normalises it (key order mirrors the decoder)", () => {
    const r = validateStatusFields(
      { state: "H", people: 2, injured: 1, building: 2, needs: ["E", "W"], t: "2026-11-18T19:05:30+03:00", name: "Ayşe" },
      {},
    );
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.fields).toEqual({
      state: "H",
      people: 2,
      injured: 1,
      building: 2,
      needs: ["W", "E"],
      t: "2026-11-18T16:05:00Z",
      name: "Ayse",
    });
    expect(Object.keys(r.fields!)).toEqual(["state", "people", "injured", "building", "needs", "t", "name"]);
  });

  it("uses opts.now when t is missing, null or empty", () => {
    for (const t of [undefined, null, ""]) {
      const r = validateStatusFields({ state: "S", needs: [], t }, { now: "2026-11-18T16:05:42.123Z" });
      expect(r.ok).toBe(true);
      expect(r.fields?.t).toBe(NOW);
    }
  });

  it("treats null optional fields as absent", () => {
    const r = validateStatusFields(
      { state: "S", needs: null, people: null, injured: null, building: null, name: null },
      { now: NOW },
    );
    expect(r).toEqual({ ok: true, fields: { state: "S", needs: [], t: NOW }, errors: [] });
  });

  it("keeps zero counts (0 is not 'unknown')", () => {
    const r = validateStatusFields({ state: "S", needs: [], people: 0, injured: 0, building: 0 }, { now: NOW });
    expect(r.fields).toMatchObject({ people: 0, injured: 0, building: 0 });
  });

  it("ignores unknown keys", () => {
    const r = validateStatusFields({ state: "S", needs: [], foo: 1, confidence: 0.9, __proto__x: 1 }, { now: NOW });
    expect(r.ok).toBe(true);
    expect(Object.keys(r.fields!)).toEqual(["state", "needs", "t"]);
  });

  it("drops a name that folds to empty", () => {
    const r = validateStatusFields({ state: "S", needs: [], name: "😀🏠" }, { now: NOW });
    expect(r.ok).toBe(true);
    expect(r.fields).not.toHaveProperty("name");
  });

  it("folds and truncates long Turkish names to 12 chars", () => {
    const r = validateStatusFields({ state: "S", needs: [], name: "Hüseyin Gümüşdağ" }, { now: NOW });
    expect(r.fields?.name).toBe("Huseyin Gumu");
  });
});

describe("validateStatusFields: leniency for small models (never widens ranges)", () => {
  it("state is trimmed and case-insensitive", () => {
    for (const s of ["h", " H ", "h\n"]) {
      expect(validateStatusFields({ state: s, needs: [] }, { now: NOW }).fields?.state).toBe("H");
    }
  });

  it("integers may arrive as digit strings", () => {
    const r = validateStatusFields({ state: "S", needs: [], people: "3", injured: " 0 ", building: "1" }, { now: NOW });
    expect(r.fields).toMatchObject({ people: 3, injured: 0, building: 1 });
  });

  it("'null' and empty strings for counts mean unknown", () => {
    const r = validateStatusFields({ state: "S", needs: [], people: "null", injured: "", building: "NULL" }, { now: NOW });
    expect(r.ok).toBe(true);
    expect(r.fields).not.toHaveProperty("people");
    expect(r.fields).not.toHaveProperty("injured");
    expect(r.fields).not.toHaveProperty("building");
  });

  it("needs may be lowercase, duplicated, unordered or a single string", () => {
    expect(validateStatusFields({ state: "H", needs: ["e", "w", "W", " m "] }, { now: NOW }).fields?.needs).toEqual([
      "W",
      "M",
      "E",
    ]);
    expect(validateStatusFields({ state: "H", needs: "EW" }, { now: NOW }).fields?.needs).toEqual(["W", "E"]);
    expect(validateStatusFields({ state: "H", needs: "w, f m" }, { now: NOW }).fields?.needs).toEqual(["W", "F", "M"]);
    expect(validateStatusFields({ state: "H", needs: "" }, { now: NOW }).fields?.needs).toEqual([]);
  });
});

describe("validateStatusFields: out-of-range / enum / type errors are rejected", () => {
  const base = { state: "S", needs: [] as unknown[] };

  it.each([
    ["people", 10],
    ["people", -1],
    ["people", 1.5],
    ["people", "10"],
    ["people", "2.0"],
    ["people", "iki"],
    ["people", true],
    ["people", [2]],
    ["people", { n: 2 }],
    ["people", Number.NaN],
    ["people", Number.POSITIVE_INFINITY],
    ["injured", 10],
    ["injured", -3],
    ["injured", "-1"],
    ["building", 4],
    ["building", -1],
    ["building", "3a"],
    ["building", 2.5],
  ])("%s = %j -> OUT_OF_RANGE (never clamped)", (key, value) => {
    const r = validateStatusFields({ ...base, [key]: value }, { now: NOW });
    expect(r.ok).toBe(false);
    expect(r.fields).toBeUndefined();
    expect(r.errors).toContainEqual(expect.objectContaining({ field: key, code: "OUT_OF_RANGE" }));
  });

  it.each([["X"], ["SAFE"], [""], ["Ş"], [5], [true], [["S"]], [{ v: "S" }]])("state = %j -> BAD_STATE", (state) => {
    const r = validateStatusFields({ ...base, state }, { now: NOW });
    expect(r.ok).toBe(false);
    expect(r.fields).toBeUndefined();
    expect(fieldsOf(r)).toContain("state");
    expect(codes(r)).toContain("BAD_STATE");
  });

  it("missing state -> MISSING_FIELD", () => {
    for (const state of [undefined, null]) {
      const r = validateStatusFields({ needs: [], state }, { now: NOW });
      expect(r.errors).toContainEqual(expect.objectContaining({ field: "state", code: "MISSING_FIELD" }));
    }
  });

  it.each([
    [["W", "Q"], "needs[1]"],
    [["water"], "needs[0]"],
    [[1], "needs[0]"],
    [[null], "needs[0]"],
    ["WQ", "needs[1]"],
    [{ W: true }, "needs"],
    [7, "needs"],
  ])("needs = %j -> BAD_NEEDS at %s", (needs, field) => {
    const r = validateStatusFields({ ...base, needs }, { now: NOW });
    expect(r.ok).toBe(false);
    expect(r.errors).toContainEqual(expect.objectContaining({ field, code: "BAD_NEEDS" }));
  });

  it.each([
    ["2026-11-18T16:05:00"],
    ["2026-13-01T00:00:00Z"],
    ["2027-02-29T12:00:00Z"],
    ["2100-01-01T00:00:00Z"],
    ["1999-12-31T23:59:00Z"],
    ["yesterday"],
    ["18.11.2026 16:05"],
  ])("t = %j -> BAD_TIME", (t) => {
    const r = validateStatusFields({ ...base, t }, { now: NOW });
    expect(r.ok).toBe(false);
    expect(r.errors).toContainEqual(expect.objectContaining({ field: "t", code: "BAD_TIME" }));
  });

  it("non-string t -> BAD_TIME", () => {
    for (const t of [1763481900000, true, {}]) {
      const r = validateStatusFields({ ...base, t }, { now: NOW });
      expect(r.errors).toContainEqual(expect.objectContaining({ field: "t", code: "BAD_TIME" }));
    }
  });

  it("missing t without opts.now -> MISSING_FIELD; bad opts.now -> BAD_TIME", () => {
    expect(validateStatusFields(base).errors).toContainEqual(expect.objectContaining({ field: "t", code: "MISSING_FIELD" }));
    expect(validateStatusFields(base, { now: "nope" }).errors).toContainEqual(
      expect.objectContaining({ field: "t", code: "BAD_TIME" }),
    );
  });

  it("non-string name -> BAD_NAME", () => {
    for (const name of [42, true, ["Ayse"], { first: "Ayse" }]) {
      const r = validateStatusFields({ ...base, name }, { now: NOW });
      expect(r.errors).toContainEqual(expect.objectContaining({ field: "name", code: "BAD_NAME" }));
    }
  });

  it("collects every error, not just the first", () => {
    const r = validateStatusFields({ state: "Z", people: 12, injured: -1, building: 9, needs: ["Q"], t: "x", name: 1 });
    expect(r.ok).toBe(false);
    expect(fieldsOf(r)).toEqual(["state", "people", "injured", "building", "needs[0]", "t", "name"]);
    expect(codes(r)).toEqual(["BAD_STATE", "OUT_OF_RANGE", "OUT_OF_RANGE", "OUT_OF_RANGE", "BAD_NEEDS", "BAD_TIME", "BAD_NAME"]);
    for (const e of r.errors) expect(e.message.length).toBeGreaterThan(0);
  });

  it.each([[null], [undefined], ["S"], [42], [true], [[]], [[{ state: "S" }]]])("non-object %j -> MALFORMED", (raw) => {
    const r = validateStatusFields(raw, { now: NOW });
    expect(r).toMatchObject({ ok: false, errors: [expect.objectContaining({ code: "MALFORMED" })] });
    expect(r.fields).toBeUndefined();
  });

  it("never throws, even on hostile objects", () => {
    const hostile = {
      get state(): string {
        throw new Error("boom");
      },
    };
    expect(() => validateStatusFields(hostile, { now: NOW })).not.toThrow();
    const r = validateStatusFields(hostile, { now: NOW });
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain("MALFORMED");

    const cyclic: Record<string, unknown> = { state: "S" };
    cyclic.needs = [cyclic];
    expect(() => validateStatusFields(cyclic, { now: NOW })).not.toThrow();
    expect(validateStatusFields(cyclic, { now: NOW }).ok).toBe(false);
  });
});

describe("validateStatusFields: geohash is app-provided only", () => {
  it("ignores any geohash the model emits", () => {
    const r = validateStatusFields({ state: "H", needs: [], geohash: "sxk9g3w" }, { now: NOW });
    expect(r.ok).toBe(true);
    expect(r.fields).not.toHaveProperty("geohash");
    const bad = validateStatusFields({ state: "H", needs: [], geohash: "not-a-hash!!" }, { now: NOW });
    expect(bad.ok).toBe(true);
    expect(bad.fields).not.toHaveProperty("geohash");
  });

  it("uses opts.geohash (lowercased, first 7 chars) when the user added a location", () => {
    const r = validateStatusFields({ state: "H", needs: [] }, { now: NOW, geohash: "SXK9G3WQRT" });
    expect(r.fields?.geohash).toBe("sxk9g3w");
  });

  it("opts.geohash null/empty means no location", () => {
    for (const geohash of [null, undefined, ""]) {
      const r = validateStatusFields({ state: "H", needs: [] }, { now: NOW, geohash });
      expect(r.ok).toBe(true);
      expect(r.fields).not.toHaveProperty("geohash");
    }
  });

  it.each([["sxk9"], ["sxk9g3a"], ["sxk9g3 "]])("invalid opts.geohash %j -> BAD_GEOHASH", (geohash) => {
    const r = validateStatusFields({ state: "H", needs: [] }, { now: NOW, geohash });
    expect(r.errors).toContainEqual(expect.objectContaining({ field: "geohash", code: "BAD_GEOHASH" }));
  });
});

describe("validator output is always encodable (errors are caught before encoding)", () => {
  /** Deterministic PRNG (mulberry32). */
  function rng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const pick = <T,>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

  const stateVals = ["S", "h", " T ", "i", "U", "X", "", null, 3, "safe"];
  const countVals = [undefined, null, 0, 5, 9, 10, -1, 2.5, "4", "x", "", "null", true];
  const buildingVals = [undefined, null, 0, 3, 4, "2", -1];
  const needsVals = [undefined, null, [], ["W"], ["e", "W", "w"], "WFM", ["Q"], "WQ", 5, [1]];
  const tVals = [undefined, null, "", NOW, "2026-11-19T01:30:00+03:00", "2026-11-18T16:05", "bad", "2100-01-01T00:00:00Z", 0];
  const nameVals = [undefined, null, "Ayşe", "Çağrı Öztürk", "😀", "  ", 7, "Mehmet Ali Kaya"];
  const geoVals = [undefined, null, "", "sxk9g3w", "SXK9G3WQ", "sxk9", "aaaaaaa"];

  it("ok results always encode, fit 60 chars and decode back to the same fields", () => {
    const r = rng(2026);
    let okCount = 0;
    let rejected = 0;
    for (let n = 0; n < 3000; n++) {
      const raw: Record<string, unknown> = {
        state: pick(r, stateVals),
        people: pick(r, countVals),
        injured: pick(r, countVals),
        building: pick(r, buildingVals),
        needs: pick(r, needsVals),
        t: pick(r, tVals),
        name: pick(r, nameVals),
        geohash: pick(r, geoVals), // must be ignored
      };
      const opts = r() < 0.5 ? { now: NOW, geohash: pick(r, geoVals) } : { geohash: pick(r, geoVals) };
      const v = validateStatusFields(raw, opts);
      if (!v.ok) {
        rejected++;
        expect(v.fields).toBeUndefined();
        expect(v.errors.length).toBeGreaterThan(0);
        continue;
      }
      okCount++;
      expect(v.errors).toEqual([]);
      const enc = encodeStatus(v.fields!);
      expect(enc.ok, JSON.stringify({ raw, opts, fields: v.fields })).toBe(true);
      if (!enc.ok) continue;
      expect(enc.code.length).toBeLessThanOrEqual(CODE_MAX_LENGTH);
      const dec = decodeStatus(enc.code);
      expect(dec.ok).toBe(true);
      if (dec.ok) expect(dec.fields).toEqual(v.fields);
      // a model geohash never leaks through
      if (typeof opts.geohash !== "string" || opts.geohash === "") expect(v.fields).not.toHaveProperty("geohash");
    }
    expect(okCount).toBeGreaterThan(50);
    expect(rejected).toBeGreaterThan(50);
  });

  it("raw invalid fields that the validator rejects are also rejected by the encoder", () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ state: "S", needs: [], t: NOW, people: 10 }, "OUT_OF_RANGE"],
      [{ state: "S", needs: [], t: NOW, building: 4 }, "OUT_OF_RANGE"],
      [{ state: "X", needs: [], t: NOW }, "BAD_STATE"],
      [{ state: "S", needs: ["Q"], t: NOW }, "BAD_NEEDS"],
      [{ state: "S", needs: [], t: "bad" }, "BAD_TIME"],
      [{ state: "S", needs: [], t: NOW, name: 5 }, "BAD_NAME"],
    ];
    for (const [raw, code] of cases) {
      expect(validateStatusFields(raw).ok).toBe(false);
      const enc = encodeStatus(raw as unknown as StatusFields);
      expect(enc.ok).toBe(false);
      if (!enc.ok) expect(enc.error).toBe(code);
    }
  });
});

// ---------------------------------------------------------------------------
// parseModelJson tolerance
// ---------------------------------------------------------------------------

describe("parseModelJson tolerance", () => {
  const obj = { state: "H", needs: ["W"], people: 2 };
  const json = JSON.stringify(obj);

  it.each([
    ["plain JSON", json],
    ["pretty JSON", JSON.stringify(obj, null, 2)],
    ["surrounding whitespace", `\n\n  ${json}  \n`],
    ["leading BOM", `﻿${json}`],
    ["```json fence", "```json\n" + json + "\n```"],
    ["``` fence without language", "```\n" + json + "\n```"],
    ["fence with CRLF", "```json\r\n" + json + "\r\n```"],
    ["fence with prose around", "Here is the result:\n```json\n" + json + "\n```\nHope this helps!"],
    ["prose before", `Sure! ${json}`],
    ["prose after", `${json}\nI extracted the status above.`],
    ["prose both sides, Turkish", `Tamam, işte sonuç: ${json} — başka bir şey?`],
    ["inline single-line fence", "```json " + json + "```"],
  ])("%s", (_label, text) => {
    expect(parseModelJson(text)).toEqual({ ok: true, value: obj });
  });

  it("handles braces and quotes inside string values", () => {
    const tricky = { state: "H", needs: [], name: 'Ali "{baba}" ]x[' };
    expect(parseModelJson(`Result: ${JSON.stringify(tricky)} ok`)).toEqual({ ok: true, value: tricky });
  });

  it("handles escaped backslashes before closing quotes", () => {
    const tricky = { state: "S", needs: [], name: "a\\" };
    expect(parseModelJson(`x ${JSON.stringify(tricky)} y`)).toEqual({ ok: true, value: tricky });
  });

  it("returns the first parseable object when there are several", () => {
    expect(parseModelJson('first {"state":"S","needs":[]} then {"state":"H","needs":[]}')).toEqual({
      ok: true,
      value: { state: "S", needs: [] },
    });
  });

  it("skips a broken object and finds a later valid one", () => {
    expect(parseModelJson('{state: S} oops, corrected: {"state":"T","needs":["E"]}')).toEqual({
      ok: true,
      value: { state: "T", needs: ["E"] },
    });
  });

  it("prefers a fenced block over earlier prose braces", () => {
    const text = 'I think {maybe} this:\n```json\n{"state":"I","needs":["M"]}\n```';
    expect(parseModelJson(text)).toEqual({ ok: true, value: { state: "I", needs: ["M"] } });
  });

  it("finds JSON inside a fence that also contains prose", () => {
    const text = '```\nAnswer: {"state":"S","needs":[]}\n```';
    expect(parseModelJson(text)).toEqual({ ok: true, value: { state: "S", needs: [] } });
  });

  it("accepts nested objects and top-level arrays", () => {
    expect(parseModelJson('note {"a":{"b":[1,{"c":2}]}} end')).toEqual({ ok: true, value: { a: { b: [1, { c: 2 }] } } });
    expect(parseModelJson('labels: [{"id":"m1","label":"rescue"}]')).toEqual({
      ok: true,
      value: [{ id: "m1", label: "rescue" }],
    });
  });

  it("accepts bare scalars only when they are the whole text", () => {
    expect(parseModelJson("42")).toEqual({ ok: true, value: 42 });
    expect(parseModelJson('"hi"')).toEqual({ ok: true, value: "hi" });
    expect(parseModelJson("null")).toEqual({ ok: true, value: null });
    expect(parseModelJson("the answer is 42").ok).toBe(false);
  });

  it.each([
    ["empty", ""],
    ["whitespace", "   \n\t "],
    ["BOM only", "﻿"],
    ["prose only", "I could not determine the status."],
    ["unbalanced", '{"state":"S","needs":['],
    ["mismatched brackets", '{"state":"S"]'],
    ["single quotes / JS literal", "{state:'S'}"],
    ["trailing comma", '{"state":"S",}'],
    ["empty fence", "```json\n```"],
  ])("rejects %s without throwing", (_label, text) => {
    const r = parseModelJson(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });

  it("rejects non-string input without throwing", () => {
    for (const v of [null, undefined, 42, {}, []]) {
      const r = parseModelJson(v as unknown as string);
      expect(r.ok).toBe(false);
    }
  });

  it("never evaluates code", () => {
    const g = globalThis as Record<string, unknown>;
    delete g.__irisPwned;
    const r = parseModelJson('{"state":"S","needs":[]}; globalThis.__irisPwned = true');
    expect(r).toEqual({ ok: true, value: { state: "S", needs: [] } });
    expect(parseModelJson("(() => { globalThis.__irisPwned = true })()").ok).toBe(false);
    expect(g.__irisPwned).toBeUndefined();
  });

  it("copes with very large outputs quickly", () => {
    const big = "x".repeat(500_000) + json;
    const t0 = Date.now();
    expect(() => parseModelJson(big)).not.toThrow();
    const many = "{".repeat(20_000);
    expect(parseModelJson(many).ok).toBe(false);
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

// ---------------------------------------------------------------------------
// End-to-end: model text -> parse -> validate -> encode -> decode
// ---------------------------------------------------------------------------

describe("model output pipeline", () => {
  it("a fenced, slightly sloppy model answer becomes a valid code", () => {
    const text = 'Here you go:\n```json\n{"state":"t","people":"1","building":2,"needs":"e","name":"Çağrı","geohash":"u4pruyd"}\n```';
    const out = modelToCode(text, { now: NOW });
    expect(out.stage).toBe("encode");
    if (out.stage !== "encode") return;
    expect(out.enc).toEqual({ ok: true, code: expect.stringMatching(/^I1\|T\|P1\|B2\|NE\|T2611181605\|UCagri\|C[A-Z2-7]{2}$/) });
    if (out.enc.ok) {
      const dec = decodeStatus(out.enc.code);
      expect(dec.ok && dec.fields).toEqual({ state: "T", people: 1, building: 2, needs: ["E"], t: NOW, name: "Cagri" });
    }
  });

  it("an out-of-range model answer is stopped at validation (manual form fallback)", () => {
    const out = modelToCode('{"state":"H","people":12,"needs":["W"]}', { now: NOW });
    expect(out.stage).toBe("validate");
    if (out.stage === "validate") expect(out.errors).toContainEqual(expect.objectContaining({ field: "people", code: "OUT_OF_RANGE" }));
  });

  it("a non-JSON model answer is stopped at parsing", () => {
    expect(modelToCode("Üzgünüm, yardımcı olamam.", { now: NOW }).stage).toBe("parse");
  });

  it("an app-provided geohash is included, a model geohash is not", () => {
    const withLoc = modelToCode('{"state":"S","needs":[],"geohash":"u4pruyd"}', { now: NOW, geohash: "sxk9g3w" });
    expect(withLoc.stage === "encode" && withLoc.enc.ok && withLoc.enc.code).toContain("|Gsxk9g3w|");
    const noLoc = modelToCode('{"state":"S","needs":[],"geohash":"u4pruyd"}', { now: NOW });
    expect(noLoc.stage === "encode" && noLoc.enc.ok && noLoc.enc.code).toBe("I1|S|T2611181605|CAK");
  });
});
