// Generates spec/codec/golden.json by running the reference TypeScript codec.
// Run: node packages/core/scripts/gen-golden.ts   (Node >= 23.6, native type stripping)
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  crc16CcittFalse,
  crcChars,
  decodeGeohash,
  decodeStatus,
  encodeGeohash,
  encodeStatus,
  foldAscii,
  foldName,
  withCrc,
} from "../src/index.ts";
import type { StatusFields } from "../src/types.ts";

const out = fileURLToPath(new URL("../../../spec/codec/golden.json", import.meta.url));

const T = "2026-11-18T16:05:00Z";
const base = (over: Partial<StatusFields> & Record<string, unknown> = {}): StatusFields =>
  ({ state: "S", needs: [], t: T, ...over }) as StatusFields;

// ---------- CRC ----------
const crcInputs = ["123456789", "", "I1|S|T2611181605", "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAYSE", "i1|s|t2611181605"];
const crc = crcInputs.map((input) => {
  const v = crc16CcittFalse(input);
  return { input, crc16: v, crc16Hex: "0x" + v.toString(16).toUpperCase().padStart(4, "0"), chars: crcChars(input) };
});

// ---------- Folding ----------
const foldInputs = [
  "Ayşe", "Çağrı Öztürk", "İSMAİL", "ılık ışık", "Gülşen Ünal", "Kerem Aydin Ozturk", "Mehmet Ali Kaya",
  "O'Brien-Smith", "José Müller", "Straße", "  çok   boşluk  ", "😀🏠", "Ali\nVeli", "Dr. Ece_Tan!", "Hüseyin Gümüşdağ",
];
const fold = foldInputs.map((input) => ({ input, foldAscii: foldAscii(input), foldName: foldName(input) }));

// ---------- Geohash ----------
const geoPoints: [number, number][] = [
  [57.64911, 10.40744],
  [40.9903, 29.029],
  [41.0082, 28.9784],
  [37.0662, 37.3833],
  [-33.8688, 151.2093],
  [0, 0],
  [90, 180],
  [-90, -180],
];
const geohashEncode = geoPoints.map(([lat, lon]) => ({ lat, lon, precision: 7, hash: encodeGeohash(lat, lon, 7) }));
const geohashDecode = ["sxk9g3w", "u4pruyd", "sxk9hw4", "0000000", "zzzzzzz"].map((hash) => ({ hash, ...decodeGeohash(hash) }));

// ---------- Encode ----------
type EncCase = { id: string; description: string; input: Record<string, unknown> };
const encCases: EncCase[] = [
  { id: "enc-full", description: "all fields (PLAN example)", input: base({ state: "H", people: 2, injured: 1, building: 2, needs: ["W", "E"], geohash: "sxk9g3w", name: "Ayşe" }) },
  { id: "enc-minimal-safe", description: "only required fields", input: base() },
  { id: "enc-state-H", description: "state H", input: base({ state: "H" }) },
  { id: "enc-state-T", description: "state T trapped", input: base({ state: "T", people: 1, building: 2, needs: ["E"] }) },
  { id: "enc-state-I", description: "state I injured person with me", input: base({ state: "I", people: 1, injured: 1, needs: ["M"] }) },
  { id: "enc-state-U", description: "state U unknown", input: base({ state: "U" }) },
  { id: "enc-needs-canonical", description: "needs reordered + deduplicated into W F M X C E order", input: base({ state: "H", needs: ["E", "C", "W", "E", "M"] }) },
  { id: "enc-needs-all", description: "all six needs", input: base({ state: "H", needs: ["X", "M", "F", "W", "E", "C"] }) },
  { id: "enc-zeros", description: "zero values are written, not omitted", input: base({ people: 0, injured: 0, building: 0 }) },
  { id: "enc-building-outside", description: "B3 we are outside", input: base({ people: 4, building: 3, needs: ["X"] }) },
  { id: "enc-nulls-omitted", description: "null optional fields are omitted", input: base({ people: null, injured: null, building: null, geohash: null, name: null }) },
  { id: "enc-empty-strings-omitted", description: "empty geohash and name are omitted", input: base({ geohash: "", name: "" }) },
  { id: "enc-name-turkish", description: "Turkish folding, exactly 12 chars", input: base({ name: "Çağrı Öztürk" }) },
  { id: "enc-name-dotted-I", description: "dotted capital I folds to I", input: base({ name: "İSMAİL" }) },
  { id: "enc-name-truncate", description: "name truncated to 12", input: base({ name: "Mehmet Ali Kaya" }) },
  { id: "enc-name-truncate-trailing-space", description: "truncation leaving trailing space is trimmed", input: base({ name: "Kerem Aydin Ozturk" }) },
  { id: "enc-name-punctuation", description: "disallowed punctuation dropped", input: base({ name: "O'Brien-Smith" }) },
  { id: "enc-name-spaces", description: "spaces collapsed and trimmed", input: base({ name: "  çok   boşluk  " }) },
  { id: "enc-name-emoji-only", description: "name folding to empty omits U", input: base({ name: "😀🏠" }) },
  { id: "enc-geohash-truncate", description: "longer geohash truncated to 7 and lowercased", input: base({ geohash: "SXK9G3WQRT" }) },
  { id: "enc-time-offset", description: "+03:00 converted to UTC (crosses midnight)", input: base({ t: "2026-11-19T01:30:00+03:00" }) },
  { id: "enc-time-seconds", description: "seconds and millis truncated", input: base({ t: "2026-11-18T16:05:59.999Z" }) },
  { id: "enc-time-no-seconds", description: "HH:mm without seconds", input: base({ t: "2026-11-18T16:05Z" }) },
  { id: "enc-time-leap-day", description: "valid leap day", input: base({ t: "2028-02-29T23:59:00Z" }) },
  { id: "enc-max-length", description: "longest possible code (60 chars)", input: base({ state: "H", people: 9, injured: 9, building: 3, needs: ["W", "F", "M", "X", "C", "E"], geohash: "sxk9g3w", name: "Abcdefghijkl" }) },
  { id: "enc-err-people-10", description: "people > 9", input: base({ people: 10 }) },
  { id: "enc-err-injured-negative", description: "injured < 0", input: base({ injured: -1 }) },
  { id: "enc-err-people-fraction", description: "people not an integer", input: base({ people: 1.5 }) },
  { id: "enc-err-people-string", description: "people as string", input: base({ people: "2" }) },
  { id: "enc-err-building-4", description: "building > 3", input: base({ building: 4 }) },
  { id: "enc-err-state-X", description: "unknown state", input: base({ state: "X" }) },
  { id: "enc-err-state-lowercase", description: "encoder requires uppercase state", input: base({ state: "s" }) },
  { id: "enc-err-needs-unknown", description: "unknown need letter", input: base({ needs: ["W", "Q"] }) },
  { id: "enc-err-geohash-short", description: "geohash shorter than 7", input: base({ geohash: "sxk9" }) },
  { id: "enc-err-geohash-char", description: "geohash with invalid char 'a'", input: base({ geohash: "sxk9g3a" }) },
  { id: "enc-err-t-missing", description: "t missing", input: { state: "S", needs: [] } },
  { id: "enc-err-t-month", description: "month 13", input: base({ t: "2026-13-01T00:00:00Z" }) },
  { id: "enc-err-t-no-zone", description: "no time zone", input: base({ t: "2026-11-18T16:05:00" }) },
  { id: "enc-err-t-year-2100", description: "year outside 2000-2099", input: base({ t: "2100-01-01T00:00:00Z" }) },
  { id: "enc-err-t-not-leap", description: "Feb 29 in a non-leap year", input: base({ t: "2027-02-29T12:00:00Z" }) },
];
const encode = encCases.map((c) => {
  const r = encodeStatus(c.input as unknown as StatusFields);
  return {
    ...c,
    expected: r.ok ? { ok: true, code: r.code, length: r.code.length } : { ok: false, error: r.error, field: r.field },
  };
});

const code = (id: string): string => {
  const e = encode.find((x) => x.id === id)!.expected;
  if (!("code" in e) || !e.code) throw new Error(id);
  return e.code;
};
const full = code("enc-full");
const flip = (s: string, i: number): string => s.slice(0, i) + (s[i] === "2" ? "3" : "2") + s.slice(i + 1);
const badCrc = full.slice(0, -2) + (full.endsWith("AA") ? "BB" : "AA");

// ---------- Decode ----------
type DecCase = { id: string; description: string; input: string };
const decCases: DecCase[] = [
  { id: "dec-canonical", description: "canonical code", input: full },
  { id: "dec-minimal", description: "minimal code", input: code("enc-minimal-safe") },
  { id: "dec-max-length", description: "longest code", input: code("enc-max-length") },
  { id: "dec-lowercase", description: "whole code lowercased (CRC is over uppercase)", input: full.toLowerCase() },
  { id: "dec-uppercase", description: "whole code uppercased (geohash returned lowercase)", input: full.toUpperCase() },
  { id: "dec-embedded-tr", description: "code inside a Turkish SMS", input: `Iyiyim, annem yanimda. ${full} Kadikoy'deyiz` },
  { id: "dec-embedded-start-end", description: "code at start followed by punctuation", input: `${full}. Arayin lutfen` },
  { id: "dec-embedded-label", description: "code after a label with colon", input: `Iris:${code("enc-state-T")}` },
  { id: "dec-whitespace-pipes", description: "spaces around separators", input: full.split("|").join(" | ") },
  { id: "dec-newline-pipes", description: "line breaks around separators", input: full.replace(/\|/g, "\n|\r\n") },
  { id: "dec-nbsp-pipes", description: "no-break spaces around separators", input: full.replace(/\|/g, " | ") },
  { id: "dec-two-codes-first-bad", description: "first candidate has bad CRC, second valid one is returned", input: `${badCrc} duzeltme: ${code("enc-state-H")}` },
  { id: "dec-two-codes-both-valid", description: "two valid codes: leftmost wins", input: `${code("enc-state-U")} ${code("enc-state-H")}` },
  { id: "dec-needs-any-order", description: "needs in non-canonical order accepted, canonicalised", input: withCrc("I1|H|NEMW|T2611181605") },
  { id: "dec-name-with-space", description: "name with internal space", input: code("enc-name-turkish") },
  { id: "dec-only-geohash", description: "geohash without name", input: code("enc-geohash-truncate") },
  { id: "dec-err-bad-crc", description: "CRC chars altered", input: badCrc },
  { id: "dec-err-bad-crc-body", description: "body digit altered (P2 -> P3)", input: flip(full, full.indexOf("P2") + 1) },
  { id: "dec-err-unknown-version", description: "I2 with a correct CRC", input: withCrc("I2|S|T2611181605") },
  { id: "dec-err-unknown-version-2digit", description: "I12 version", input: withCrc("I12|S|T2611181605") },
  { id: "dec-err-p-letter", description: "P not a digit", input: withCrc("I1|S|PA|T2611181605") },
  { id: "dec-err-p-two-digits", description: "P10", input: withCrc("I1|S|P10|T2611181605") },
  { id: "dec-err-b-5", description: "B5 out of range", input: withCrc("I1|S|B5|T2611181605") },
  { id: "dec-err-state-unknown", description: "state X", input: withCrc("I1|X|T2611181605") },
  { id: "dec-err-state-missing", description: "first field is not a state", input: withCrc("I1|P2|T2611181605") },
  { id: "dec-err-order", description: "J before P", input: withCrc("I1|H|J1|P2|T2611181605") },
  { id: "dec-err-duplicate-field", description: "P repeated", input: withCrc("I1|H|P1|P2|T2611181605") },
  { id: "dec-err-unknown-tag", description: "unknown tag Q", input: withCrc("I1|H|Q1|T2611181605") },
  { id: "dec-err-empty-field", description: "empty field", input: withCrc("I1|H||T2611181605") },
  { id: "dec-err-missing-t", description: "no T field", input: withCrc("I1|H|P2") },
  { id: "dec-err-empty-body", description: "no fields at all", input: withCrc("I1") },
  { id: "dec-err-needs-unknown", description: "need Q", input: withCrc("I1|H|NWQ|T2611181605") },
  { id: "dec-err-needs-repeated", description: "need W twice", input: withCrc("I1|H|NWW|T2611181605") },
  { id: "dec-err-needs-empty", description: "empty N", input: withCrc("I1|H|N|T2611181605") },
  { id: "dec-err-geohash-short", description: "geohash 5 chars", input: withCrc("I1|H|Gsxk9g|T2611181605") },
  { id: "dec-err-geohash-char", description: "geohash with 'a'", input: withCrc("I1|H|Gsxk9g3a|T2611181605") },
  { id: "dec-err-time-month", description: "month 13", input: withCrc("I1|S|T2613011200") },
  { id: "dec-err-time-feb30", description: "Feb 30", input: withCrc("I1|S|T2602301200") },
  { id: "dec-err-time-short", description: "T with 8 digits", input: withCrc("I1|S|T26111816") },
  { id: "dec-err-name-long", description: "name 13 chars", input: withCrc("I1|S|T2611181605|UAbcdefghijklm") },
  { id: "dec-err-name-char", description: "name with underscore", input: withCrc("I1|S|T2611181605|UAyse_K") },
  { id: "dec-err-name-double-space", description: "name with double space", input: withCrc("I1|S|T2611181605|UAyse  K") },
  { id: "dec-err-non-ascii", description: "non-ASCII inside code", input: "I1|S|T2611181605|UAyşe|CAA" },
  { id: "dec-notfound-plain", description: "no code at all", input: "Merhaba, iyiyim. Telefonum bitmek uzere." },
  { id: "dec-notfound-prefixed", description: "I preceded by a letter/digit is not a code start", input: "X" + full },
  { id: "dec-notfound-crc-followed-by-letter", description: "CRC followed by alphanumeric", input: full + "X" },
  { id: "dec-notfound-split-field", description: "line break inside a field", input: full.replace("T2611181605", "T26111\n81605") },
  { id: "dec-notfound-no-crc", description: "CRC field missing", input: "I1|S|T2611181605" },
];
const decode = decCases.map((c) => {
  const r = decodeStatus(c.input);
  return { ...c, expected: r.ok ? { ok: true, fields: r.fields, code: r.code } : { ok: false, error: r.error } };
});

const golden = {
  $comment: "Generated by packages/core/scripts/gen-golden.ts from the reference TS codec. Do not edit by hand. Ports must reproduce every expected value exactly (for decode errors: the error code).",
  codec: "I1",
  schema: "schema.json",
  crc,
  fold,
  geohash: { encode: geohashEncode, decode: geohashDecode },
  encode,
  decode,
};

writeFileSync(out, JSON.stringify(golden, null, 2) + "\n");
console.log(`wrote ${out}: ${encode.length} encode, ${decode.length} decode, ${crc.length} crc, ${fold.length} fold vectors`);
