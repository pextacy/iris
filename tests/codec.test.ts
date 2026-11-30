import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BASE32_ALPHABET,
  CODE_MAX_LENGTH,
  GEOHASH_ALPHABET,
  SMS_BUDGET,
  asciiUpper,
  buildSmsBody,
  crc16CcittFalse,
  crcChars,
  decodeAll,
  decodeGeohash,
  decodeStatus,
  encodeGeohash,
  encodeStatus,
  foldAscii,
  foldForSearch,
  foldName,
  type StatusFields,
} from "@iris/core";

// ---------------------------------------------------------------------------
// Golden vectors (spec/codec/golden.json is the cross-platform source of truth)
// ---------------------------------------------------------------------------

interface CrcVector { input: string; crc16: number; crc16Hex: string; chars: string }
interface FoldVector { input: string; foldAscii: string; foldName: string }
interface GeoEncVector { lat: number; lon: number; precision: number; hash: string }
interface GeoDecVector { hash: string; lat: number; lon: number; latErr: number; lonErr: number }
interface EncodeVector {
  id: string;
  description: string;
  input: Record<string, unknown>;
  expected: { ok: true; code: string; length: number } | { ok: false; error: string; field: string };
}
interface DecodeVector {
  id: string;
  description: string;
  input: string;
  expected: { ok: true; fields: StatusFields; code: string } | { ok: false; error: string };
}
interface Golden {
  codec: string;
  crc: CrcVector[];
  fold: FoldVector[];
  geohash: { encode: GeoEncVector[]; decode: GeoDecVector[] };
  encode: EncodeVector[];
  decode: DecodeVector[];
}

const goldenPath = fileURLToPath(new URL("../spec/codec/golden.json", import.meta.url));
const golden = JSON.parse(readFileSync(goldenPath, "utf8")) as Golden;

const okEncodes = golden.encode.filter(
  (v): v is EncodeVector & { expected: { ok: true; code: string; length: number } } => v.expected.ok,
);
const okDecodes = golden.decode.filter(
  (v): v is DecodeVector & { expected: { ok: true; fields: StatusFields; code: string } } => v.expected.ok,
);

/** Small deterministic PRNG (mulberry32) so fuzz cases are reproducible. */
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

describe("golden.json sanity", () => {
  it("is the I1 codec and contains every vector group", () => {
    expect(golden.codec).toBe("I1");
    expect(golden.crc.length).toBeGreaterThan(0);
    expect(golden.fold.length).toBeGreaterThan(0);
    expect(golden.geohash.encode.length).toBeGreaterThan(0);
    expect(golden.geohash.decode.length).toBeGreaterThan(0);
    expect(okEncodes.length).toBeGreaterThan(0);
    expect(golden.encode.length).toBeGreaterThan(okEncodes.length);
    expect(okDecodes.length).toBeGreaterThan(0);
    expect(golden.decode.length).toBeGreaterThan(okDecodes.length);
  });

  it("has unique vector ids", () => {
    const ids = [...golden.encode, ...golden.decode].map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("golden: CRC-16/CCITT-FALSE", () => {
  it.each(golden.crc)("crc16($input) = $crc16Hex -> $chars", (v) => {
    expect(crc16CcittFalse(v.input)).toBe(v.crc16);
    expect(`0x${v.crc16.toString(16).toUpperCase().padStart(4, "0")}`).toBe(v.crc16Hex);
  });

  it("standard check value 123456789 -> 0x29B1", () => {
    expect(crc16CcittFalse("123456789")).toBe(0x29b1);
  });

  it.each(golden.crc)("crcChars is case-insensitive and uses the top 10 bits ($input)", (v) => {
    const upper = crc16CcittFalse(asciiUpper(v.input));
    const top10 = upper >> 6;
    const expected = BASE32_ALPHABET[(top10 >> 5) & 31]! + BASE32_ALPHABET[top10 & 31]!;
    expect(crcChars(v.input)).toBe(expected);
    expect(crcChars(v.input.toLowerCase())).toBe(crcChars(v.input.toUpperCase()));
  });

  it("crc vectors over an uppercase prefix give the golden chars", () => {
    for (const v of golden.crc) {
      if (v.input === asciiUpper(v.input)) expect(crcChars(v.input)).toBe(v.chars);
    }
  });
});

describe("golden: folding", () => {
  it.each(golden.fold)("foldAscii / foldName($input)", (v) => {
    expect(foldAscii(v.input)).toBe(v.foldAscii);
    expect(foldName(v.input)).toBe(v.foldName);
  });
});

describe("golden: geohash", () => {
  it.each(golden.geohash.encode)("encode($lat, $lon) = $hash", (v) => {
    expect(encodeGeohash(v.lat, v.lon, v.precision)).toBe(v.hash);
  });

  it.each(golden.geohash.decode)("decode($hash)", (v) => {
    const box = decodeGeohash(v.hash);
    expect(box.lat).toBe(v.lat);
    expect(box.lon).toBe(v.lon);
    expect(box.latErr).toBe(v.latErr);
    expect(box.lonErr).toBe(v.lonErr);
  });
});

describe("golden: encode", () => {
  it.each(golden.encode)("$id: $description", (v) => {
    const r = encodeStatus(v.input as unknown as StatusFields);
    if (v.expected.ok) {
      expect(r).toEqual({ ok: true, code: v.expected.code });
      if (r.ok) expect(r.code.length).toBe(v.expected.length);
    } else {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toBe(v.expected.error);
        expect(r.field).toBe(v.expected.field);
        expect(typeof r.message).toBe("string");
      }
    }
  });
});

describe("golden: decode", () => {
  it.each(golden.decode)("$id: $description", (v) => {
    const r = decodeStatus(v.input);
    if (v.expected.ok) {
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.fields).toEqual(v.expected.fields);
        // key order matters for byte-for-byte JSON parity across ports
        expect(Object.keys(r.fields)).toEqual(Object.keys(v.expected.fields));
        expect(r.code).toBe(v.expected.code);
      }
    } else {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe(v.expected.error);
    }
  });
});

// ---------------------------------------------------------------------------
// Round trips
// ---------------------------------------------------------------------------

describe("round trip", () => {
  it.each(okEncodes)("$id: encode -> decode -> encode is stable", (v) => {
    const code = v.expected.code;
    const dec = decodeStatus(code);
    expect(dec.ok).toBe(true);
    if (!dec.ok) return;
    expect(dec.code).toBe(code);
    const again = encodeStatus(dec.fields);
    expect(again).toEqual({ ok: true, code });
  });

  it.each(okDecodes)("$id: decoded fields re-encode to the canonical code", (v) => {
    const enc = encodeStatus(v.expected.fields);
    expect(enc).toEqual({ ok: true, code: v.expected.code });
    const dec = decodeStatus(v.expected.code);
    expect(dec.ok && dec.fields).toEqual(v.expected.fields);
  });

  it.each(okEncodes)("$id: lowercased and uppercased codes still decode to the same canonical code", (v) => {
    const code = v.expected.code;
    const lower = decodeStatus(code.toLowerCase());
    expect(lower.ok).toBe(true);
    const upper = decodeStatus(code.toUpperCase());
    expect(upper.ok).toBe(true);
    if (lower.ok && upper.ok) {
      // state, needs, geohash and t are canonicalised; only the name keeps its received case
      expect({ ...lower.fields, name: undefined }).toEqual({ ...upper.fields, name: undefined });
      const orig = decodeStatus(code);
      if (orig.ok) expect({ ...lower.fields, name: undefined }).toEqual({ ...orig.fields, name: undefined });
    }
  });

  it("random valid fields: encode ok, length <= 60, printable ASCII, decode returns the same fields", () => {
    const r = rng(0x1a15);
    const states = ["S", "H", "T", "I", "U"] as const;
    const needsAll = ["W", "F", "M", "X", "C", "E"] as const;
    const names = ["Ayşe", "Çağrı Öztürk", "İSMAİL", "Hüseyin Gümüşdağ", "Ali", "😀", "  a  b  ", "Dr. Ece", null];
    for (let n = 0; n < 500; n++) {
      const needs = needsAll.filter(() => r() < 0.4);
      const year = 2000 + Math.floor(r() * 100);
      const month = 1 + Math.floor(r() * 12);
      const day = 1 + Math.floor(r() * 28);
      const hh = Math.floor(r() * 24);
      const mm = Math.floor(r() * 60);
      const p2 = (x: number) => String(x).padStart(2, "0");
      const fields: Record<string, unknown> = {
        state: pick(r, states),
        needs,
        t: `${year}-${p2(month)}-${p2(day)}T${p2(hh)}:${p2(mm)}:00Z`,
      };
      if (r() < 0.6) fields.people = Math.floor(r() * 10);
      if (r() < 0.6) fields.injured = Math.floor(r() * 10);
      if (r() < 0.6) fields.building = Math.floor(r() * 4);
      if (r() < 0.5) fields.geohash = Array.from({ length: 7 }, () => pick(r, GEOHASH_ALPHABET.split(""))).join("");
      if (r() < 0.7) fields.name = pick(r, names);

      const enc = encodeStatus(fields as unknown as StatusFields);
      expect(enc.ok, JSON.stringify(fields)).toBe(true);
      if (!enc.ok) continue;
      expect(enc.code.length).toBeLessThanOrEqual(CODE_MAX_LENGTH);
      expect(enc.code).toMatch(/^[\x20-\x7e]+$/);

      const dec = decodeStatus(enc.code);
      expect(dec.ok, enc.code).toBe(true);
      if (!dec.ok) continue;
      expect(dec.code).toBe(enc.code);
      expect(dec.fields.state).toBe(fields.state);
      expect(dec.fields.needs).toEqual(needs);
      expect(dec.fields.t).toBe(fields.t);
      expect(dec.fields.people).toBe(fields.people);
      expect(dec.fields.injured).toBe(fields.injured);
      expect(dec.fields.building).toBe(fields.building);
      expect(dec.fields.geohash).toBe(fields.geohash);
      const folded = typeof fields.name === "string" ? foldName(fields.name) : "";
      expect(dec.fields.name).toBe(folded === "" ? undefined : folded);
    }
  });

  it("the longest possible code is exactly CODE_MAX_LENGTH (60)", () => {
    const v = golden.encode.find((e) => e.id === "enc-max-length");
    expect(v?.expected.ok).toBe(true);
    if (v?.expected.ok) expect(v.expected.code.length).toBe(CODE_MAX_LENGTH);
    for (const e of okEncodes) expect(e.expected.code.length).toBeLessThanOrEqual(CODE_MAX_LENGTH);
  });
});

// ---------------------------------------------------------------------------
// CRC detects corruption
// ---------------------------------------------------------------------------

describe("CRC detects corruption", () => {
  const codes = [...new Set(okEncodes.map((v) => v.expected.code))];

  /** All codes obtained by replacing one char of the body with another char of the same class. */
  function singleCharMutations(code: string): string[] {
    const crcStart = code.lastIndexOf("|C");
    const out: string[] = [];
    for (let i = 0; i < crcStart; i++) {
      const c = code[i]!;
      if (c === "|") continue;
      let pool: string;
      if (/[0-9]/.test(c)) pool = "0123456789";
      else if (/[A-Za-z]/.test(c)) pool = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      else continue;
      for (const repl of pool) {
        if (repl.toUpperCase() === c.toUpperCase()) continue;
        out.push(code.slice(0, i) + repl + code.slice(i + 1));
      }
    }
    return out;
  }

  it.each(codes)("every single-character substitution in %s is rejected", (code) => {
    const accepted: string[] = [];
    for (const m of singleCharMutations(code)) {
      const r = decodeStatus(m);
      if (r.ok) accepted.push(m);
    }
    expect(accepted).toEqual([]);
  });

  it.each(codes)("changing the CRC characters of %s gives BAD_CRC", (code) => {
    const crcStart = code.lastIndexOf("|C") + 2;
    const orig = code.slice(crcStart);
    for (const a of BASE32_ALPHABET) {
      for (const b of [orig[1]!, "A", "7"]) {
        const crc = a + b;
        if (crc === orig) continue;
        const r = decodeStatus(code.slice(0, crcStart) + crc);
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toBe("BAD_CRC");
      }
    }
  });

  it.each(codes)("swapping two adjacent digits in the T field of %s is rejected", (code) => {
    const t = code.indexOf("|T") + 2;
    for (let i = t; i < t + 9; i++) {
      if (code[i] === code[i + 1]) continue;
      const m = code.slice(0, i) + code[i + 1] + code[i] + code.slice(i + 2);
      expect(decodeStatus(m).ok, m).toBe(false);
    }
  });

  it("dropping or duplicating a field breaks the CRC", () => {
    const code = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT";
    const fields = code.split("|");
    for (let i = 2; i < fields.length - 2; i++) {
      const dropped = [...fields.slice(0, i), ...fields.slice(i + 1)].join("|");
      expect(decodeStatus(dropped).ok, dropped).toBe(false);
    }
    expect(decodeStatus("I1|H|P2|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT").ok).toBe(false);
  });

  it("a corrupted first code does not hide a valid second code", () => {
    const r = decodeStatus("I1|H|P3|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT ve I1|S|T2611181605|CAK");
    expect(r.ok && r.code).toBe("I1|S|T2611181605|CAK");
  });
});

// ---------------------------------------------------------------------------
// ASCII folding (Turkish)
// ---------------------------------------------------------------------------

describe("ASCII folding (Turkish)", () => {
  it("folds all Turkish letters in both cases", () => {
    expect(foldAscii("çÇğĞıİöÖşŞüÜ")).toBe("cCgGiIoOsSuU");
    expect(foldAscii("âÂîÎûÛ")).toBe("aAiIuU");
  });

  it("dotted/dotless I and i all become 'i' for search", () => {
    expect(foldForSearch("I İ ı i")).toBe("i i i i");
    expect(foldForSearch("İSTANBUL ışık")).toBe("istanbul isik");
  });

  it("decomposed input folds to the base letter (combining marks dropped, no normalisation)", () => {
    expect(foldAscii("ş")).toBe("s"); // s + combining cedilla
    expect(foldAscii("İ")).toBe("I"); // I + combining dot above
    expect(foldName("Ayşe")).toBe("Ayse");
  });

  it("drops emoji, control chars and CR but keeps LF and printable ASCII", () => {
    expect(foldAscii("a\u0000b\rc\nd😀e\u0007")).toBe("abc\nde");
    const printable = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)).join("");
    expect(foldAscii(printable)).toBe(printable);
  });

  it("maps typographic punctuation and spaces", () => {
    expect(foldAscii("‘a’ “b” c–d—e …  x\tY")).toBe("'a' \"b\" c-d-e ...  x Y");
  });

  it("foldAscii output is always printable ASCII or LF", () => {
    const r = rng(42);
    const pool = "çÇğĞıİöÖşŞüÜ ßæœ😀́\t\r\n… aZ09|";
    for (let n = 0; n < 200; n++) {
      const s = Array.from({ length: 30 }, () => pick(r, Array.from(pool))).join("");
      expect(foldAscii(s)).toMatch(/^[\x20-\x7e\n]*$/);
      const name = foldName(s);
      expect(name.length).toBeLessThanOrEqual(12);
      expect(name).toMatch(/^(?:[A-Za-z0-9.-](?:[A-Za-z0-9 .-]{0,10}[A-Za-z0-9.-])?)?$/);
      expect(name).not.toContain("  ");
    }
  });

  it("encoder folds Turkish names so the code stays ASCII", () => {
    const r = encodeStatus({ state: "S", needs: [], t: "2026-11-18T16:05:00Z", name: "Gülşen Ünal" });
    expect(r.ok && r.code).toBe(withCrcCode("I1|S|T2611181605|UGulsen Unal"));
  });

  it("decoder rejects a raw (unfolded) Turkish letter inside a code as MALFORMED", () => {
    const r = decodeStatus("I1|S|T2611181605|UAyşe|CAA");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("MALFORMED");
  });
});

function withCrcCode(prefix: string): string {
  return `${prefix}|C${crcChars(prefix)}`;
}

// ---------------------------------------------------------------------------
// SMS length budget (code + human line)
// ---------------------------------------------------------------------------

describe("SMS length budget <= 160 including the human line", () => {
  const maxCode = "I1|H|P9|J9|B3|NWFMXCE|Gsxk9g3w|T2611181605|UAbcdefghijkl|CP5";
  const longTr =
    "Enkaz altındayız, bina çöktü. Annem ve kardeşim yanımda, ikisi de yaralı. Su ve ilaç lazım. " +
    "Gürültü yapıyoruz, lütfen AFAD'a haber verin. Şişli, Halaskargazi Caddesi, 3. kat, arka taraf. ".repeat(3);

  it("budget constant is 160", () => {
    expect(SMS_BUDGET).toBe(160);
  });

  it("the longest code with a long Turkish line stays within 160 chars and is ASCII", () => {
    const body = buildSmsBody(maxCode, longTr);
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toMatch(/^[\x20-\x7e]+$/);
    expect(body.startsWith(`${maxCode} `)).toBe(true);
    expect(body.endsWith("...")).toBe(true);
    const dec = decodeStatus(body);
    expect(dec.ok && dec.code).toBe(maxCode);
  });

  it("every golden code with lines of every length 0..400 stays within budget and decodes", () => {
    const r = rng(160);
    const pool = Array.from("abcçdefgğhıijklmnoöprsştuüvyz ABCÇĞİÖŞÜ .,!?'\n\t😀");
    const codes = [...new Set(okEncodes.map((v) => v.expected.code))];
    for (const code of codes) {
      for (let len = 0; len <= 400; len += 7) {
        const line = Array.from({ length: len }, () => pick(r, pool)).join("");
        const body = buildSmsBody(code, line);
        expect(body.length, `${code} + ${len}`).toBeLessThanOrEqual(160);
        expect(body).toMatch(/^[\x20-\x7e]+$/);
        expect(body.startsWith(code)).toBe(true);
        const dec = decodeStatus(body);
        expect(dec.ok && dec.code, body).toBe(code);
      }
    }
  });

  it("a short line is kept in full (folded, whitespace collapsed) without '...'", () => {
    expect(buildSmsBody("I1|S|T2611181605|CAK", "  İyiyim,\n  evdeyiz.  ")).toBe("I1|S|T2611181605|CAK Iyiyim, evdeyiz.");
  });

  it("a line that fits exactly is not truncated; one char more is", () => {
    const code = "I1|S|T2611181605|CAK";
    const room = 160 - code.length - 1;
    const exact = "a".repeat(room);
    expect(buildSmsBody(code, exact)).toBe(`${code} ${exact}`);
    expect(buildSmsBody(code, exact).length).toBe(160);
    const over = buildSmsBody(code, exact + "b");
    expect(over.length).toBeLessThanOrEqual(160);
    expect(over.endsWith("...")).toBe(true);
  });

  it("an empty or emoji-only line yields just the code", () => {
    expect(buildSmsBody(maxCode, "")).toBe(maxCode);
    expect(buildSmsBody(maxCode, "   😀🏠  ")).toBe(maxCode);
  });

  it("a smaller budget (e.g. septet-adjusted) is respected", () => {
    const body = buildSmsBody(maxCode, longTr, 150);
    expect(body.length).toBeLessThanOrEqual(150);
    expect(decodeStatus(body).ok).toBe(true);
  });

  it("never cuts the code even if the budget is smaller than the code", () => {
    expect(buildSmsBody(maxCode, "hello", 10)).toBe(maxCode);
  });
});

// ---------------------------------------------------------------------------
// Embedded-in-text decode
// ---------------------------------------------------------------------------

describe("embedded-in-text decode", () => {
  const code = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT";

  it.each([
    ["Turkish prose around", `Iyiyim, annem yanimda. ${code} Kadikoy'deyiz`],
    ["Turkish letters around", `Çok şükür hayattayız! ${code} — Ayşe`],
    ["label with colon", `Iris:${code}`],
    ["in parentheses", `(${code})`],
    ["in quotes", `"${code}"`],
    ["after a newline", `Merhaba\n${code}\nGorusuruz`],
    ["trailing period", `${code}.`],
    ["lowercased whole SMS", `iyiyim ${code.toLowerCase()} tamam`],
    ["spaces around pipes", code.split("|").join(" | ")],
    ["forwarded chat", `[12:01] Ayse: ${code}\n[12:02] Mehmet: tamam`],
    ["emoji right before", `🙏${code}`],
  ])("%s", (_label, text) => {
    const r = decodeStatus(text);
    expect(r.ok).toBe(true);
    // the name keeps the case it was received in; everything else is canonical
    if (r.ok) expect(r.code.toUpperCase()).toBe(code.toUpperCase());
    if (r.ok && text === code.split("|").join(" | ")) expect(r.code).toBe(code);
  });

  it("a code inside a full buildSmsBody output decodes", () => {
    const body = buildSmsBody(code, "Yardım lazım, su ve kurtarma ekibi gerekli.");
    expect(decodeStatus(body).ok && decodeStatus(body)).toMatchObject({ code });
  });

  it("not a code when glued to letters/digits on either side", () => {
    expect(decodeStatus(`X${code}`)).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(decodeStatus(`5${code}`)).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(decodeStatus(`${code}X`)).toMatchObject({ ok: false, error: "NOT_FOUND" });
  });

  it("a line break inside a field breaks the code", () => {
    expect(decodeStatus(code.replace("T2611181605", "T26111\n81605"))).toMatchObject({ ok: false, error: "NOT_FOUND" });
  });

  it("plain text without a code is NOT_FOUND", () => {
    expect(decodeStatus("")).toMatchObject({ ok: false, error: "NOT_FOUND" });
    expect(decodeStatus("Iyiyim, I1 diye bir sey yok | C")).toMatchObject({ ok: false, error: "NOT_FOUND" });
  });

  it("decodeAll returns every valid code left to right and skips invalid ones", () => {
    const text = `Ben: I1|U|T2611181605|CRX\nAnnem: I1|H|P3|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT\nBabam: I1|H|T2611181605|C2D`;
    const all = decodeAll(text);
    expect(all.map((d) => d.code)).toEqual(["I1|U|T2611181605|CRX", "I1|H|T2611181605|C2D"]);
    expect(decodeStatus(text)).toMatchObject({ ok: true, code: "I1|U|T2611181605|CRX" });
  });

  it("returns the leftmost error when no candidate is valid", () => {
    const r = decodeStatus("I2|S|T2611181605|C4G sonra I1|H|P3|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT");
    expect(r).toMatchObject({ ok: false, error: "UNKNOWN_VERSION" });
  });

  it("random surrounding text never changes the decoded code", () => {
    const r = rng(7);
    const pool = Array.from("abc xyz ÇĞİÖŞÜ çğış .,!?:;()\"'-\n😀");
    for (let n = 0; n < 300; n++) {
      const before = Array.from({ length: Math.floor(r() * 40) }, () => pick(r, pool)).join("");
      const after = Array.from({ length: Math.floor(r() * 40) }, () => pick(r, pool)).join("");
      const text = `${before} ${code} ${after}`;
      const d = decodeStatus(text);
      expect(d.ok && d.code, JSON.stringify(text)).toBe(code);
    }
  });

  it("never throws on arbitrary input", () => {
    const r = rng(99);
    const pool = Array.from("I1i|CcSHTUPJBNGTU0123456789ABZ27 \n\r\t 😀şİ");
    for (let n = 0; n < 2000; n++) {
      const s = Array.from({ length: Math.floor(r() * 80) }, () => pick(r, pool)).join("");
      expect(() => decodeStatus(s)).not.toThrow();
      expect(() => decodeAll(s)).not.toThrow();
    }
  });
});
