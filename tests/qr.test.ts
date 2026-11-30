import { describe, expect, it } from "vitest";
import {
  boardLinkPayload,
  encodeQr,
  QR_MAX_BYTES,
  qrAddErrorCorrection,
  qrByteCapacity,
  qrDataCodewords,
  qrDataCodewordsFor,
  qrFormatBits,
  qrMaskBit,
  qrReedSolomon,
  qrRows,
  qrSvgPath,
  qrVersionBits,
  readScannedText,
  utf8Bytes,
  type QrCode,
} from "@iris/core";
import reference from "./fixtures/qr-reference.json";

const REFS = reference.refs as Array<{ text: string; size: number; rows: string[] }>;

// ---- Independent reader used for round trips (function-module map, unmask, zigzag, de-interleave) -------

const ALIGN: Record<number, number[]> = { 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46] };
const BLOCKS_M: Record<number, { ec: number; blocks: number[] }> = {
  1: { ec: 10, blocks: [16] },
  2: { ec: 16, blocks: [28] },
  3: { ec: 26, blocks: [44] },
  4: { ec: 18, blocks: [32, 32] },
  5: { ec: 24, blocks: [43, 43] },
  6: { ec: 16, blocks: [27, 27, 27, 27] },
  7: { ec: 18, blocks: [31, 31, 31, 31] },
  8: { ec: 22, blocks: [38, 38, 39, 39] },
  9: { ec: 22, blocks: [36, 36, 36, 37, 37] },
};

function functionMap(version: number): boolean[][] {
  const n = version * 4 + 17;
  const f = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const mark = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < n && y < n) f[y]![x] = true;
  };
  for (let i = 0; i < n; i++) {
    mark(6, i);
    mark(i, 6);
  }
  for (const [cx, cy] of [[0, 0], [n - 8, 0], [0, n - 8]] as const) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) mark(cx + x, cy + y);
  }
  const pos = ALIGN[version] ?? [];
  for (const ax of pos) {
    for (const ay of pos) {
      if ((ax === 6 && ay === 6) || (ax === 6 && ay === pos.at(-1)) || (ax === pos.at(-1) && ay === 6)) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(ax + dx, ay + dy);
    }
  }
  for (let i = 0; i < 9; i++) {
    mark(8, i);
    mark(i, 8);
  }
  for (let i = 0; i < 8; i++) {
    mark(n - 1 - i, 8);
    mark(8, n - 1 - i);
  }
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      mark(n - 11 + (i % 3), Math.floor(i / 3));
      mark(Math.floor(i / 3), n - 11 + (i % 3));
    }
  }
  return f;
}

/** Syndromes of a received RS block: all zero for a valid codeword. */
function syndromesZero(block: number[], ec: number): boolean {
  const mul = (x: number, y: number) => {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  };
  let alpha = 1;
  for (let k = 0; k < ec; k++) {
    let s = 0;
    for (const c of block) s = mul(s, alpha) ^ c;
    if (s !== 0) return false;
    alpha = mul(alpha, 2);
  }
  return true;
}

function readQr(qr: QrCode): { text: string; rsOk: boolean; mask: number } {
  const n = qr.size;
  const version = (n - 17) / 4;
  const bit = (x: number, y: number) => (qr.modules[y]![x] ? 1 : 0);
  let fmt = 0;
  for (let i = 0; i <= 5; i++) fmt |= bit(8, i) << i;
  fmt |= bit(8, 7) << 6;
  fmt |= bit(8, 8) << 7;
  fmt |= bit(7, 8) << 8;
  for (let i = 9; i < 15; i++) fmt |= bit(14 - i, 8) << i;
  const info = (fmt ^ 0x5412) >>> 10;
  const level = info >>> 3;
  const mask = info & 7;
  expect(level).toBe(0); // M
  const fn = functionMap(version);
  const bits: number[] = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let v = 0; v < n; v++) {
      const y = upward ? n - 1 - v : v;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (fn[y]![x]) continue;
        bits.push(bit(x, y) ^ (qrMaskBit(mask, x, y) ? 1 : 0));
      }
    }
  }
  const { ec, blocks } = BLOCKS_M[version]!;
  const total = blocks.reduce((a, b) => a + b, 0) + ec * blocks.length;
  const cw: number[] = [];
  for (let i = 0; i < total; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j]!;
    cw.push(v);
  }
  const data = blocks.map(() => [] as number[]);
  const ecs = blocks.map(() => [] as number[]);
  let k = 0;
  for (let i = 0; i < Math.max(...blocks); i++) blocks.forEach((len, b) => i < len && data[b]!.push(cw[k++]!));
  for (let i = 0; i < ec; i++) blocks.forEach((_, b) => ecs[b]!.push(cw[k++]!));
  const rsOk = blocks.every((_, b) => syndromesZero([...data[b]!, ...ecs[b]!], ec));
  const stream = data.flat();
  const bitAt = (i: number) => (stream[i >>> 3]! >>> (7 - (i & 7))) & 1;
  const read = (from: number, count: number) => {
    let v = 0;
    for (let i = 0; i < count; i++) v = (v << 1) | bitAt(from + i);
    return v;
  };
  expect(read(0, 4)).toBe(0b0100); // byte mode
  const len = read(4, 8);
  const bytes = Array.from({ length: len }, (_, i) => read(12 + i * 8, 8));
  return { text: Buffer.from(bytes).toString("utf8"), rsOk, mask };
}

// ---------------------------------------------------------------------------------------------------------

describe("QR encoder primitives", () => {
  it("format bits match ISO/IEC 18004 Table C.1 (level M)", () => {
    const formatM = [
      "101010000010010", "101000100100101", "101111001111100", "101101101001011",
      "100010111111001", "100000011001110", "100111110010111", "100101010100000",
    ];
    formatM.forEach((bits, mask) => expect(qrFormatBits(mask).toString(2).padStart(15, "0")).toBe(bits));
  });

  it("version information matches the standard table for versions 7-9", () => {
    expect(qrVersionBits(7)).toBe(0x07c94);
    expect(qrVersionBits(8)).toBe(0x085bc);
    expect(qrVersionBits(9)).toBe(0x09a99);
  });

  it("Reed-Solomon matches the HELLO WORLD 1-M vector", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(qrReedSolomon(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("capacities for level M", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(qrDataCodewords)).toEqual([16, 28, 44, 64, 86, 108, 124, 154, 182]);
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(qrByteCapacity)).toEqual([14, 26, 42, 62, 84, 106, 122, 152, 180]);
    expect(QR_MAX_BYTES).toBe(180);
  });

  it("data codewords use byte mode and pad bytes", () => {
    const cw = qrDataCodewordsFor([0x41], 1);
    expect(cw.slice(0, 6)).toEqual([0x40, 0x14, 0x10, 0xec, 0x11, 0xec]);
    expect(cw).toHaveLength(16);
  });

  it("interleaves unequal blocks (version 8: 2x38 + 2x39) to the full codeword count", () => {
    const data = Array.from({ length: 154 }, (_, i) => i & 0xff);
    const out = qrAddErrorCorrection(data, 8);
    expect(out).toHaveLength(242);
    // First column of each block: block starts 0, 38, 76, 115.
    expect(out.slice(0, 4)).toEqual([0, 38, 76, 115]);
    // Only the long blocks contribute a 39th codeword, right before the EC codewords.
    expect(out.slice(152, 154)).toEqual([76 + 38, 115 + 38]);
  });

  it("encodes UTF-8", () => {
    expect(utf8Bytes("aş€😀")).toEqual([0x61, 0xc5, 0x9f, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
  });
});

describe("QR symbols", () => {
  it("match libqrencode reference matrices for versions 1-6", () => {
    expect(REFS.map((r) => (r.size - 17) / 4)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const ref of REFS) {
      const matching = [0, 1, 2, 3, 4, 5, 6, 7].filter((m) => qrRows(encodeQr(ref.text, m)!).join() === ref.rows.join());
      expect(matching, ref.text).toHaveLength(1);
      const qr = encodeQr(ref.text, matching[0])!;
      expect(qr.size).toBe(ref.size);
      expect(qr.version).toBe((ref.size - 17) / 4);
    }
  });

  it("picks the smallest version and rejects too long input", () => {
    expect(encodeQr("x".repeat(14))!.version).toBe(1);
    expect(encodeQr("x".repeat(15))!.version).toBe(2);
    expect(encodeQr("x".repeat(106))!.version).toBe(6);
    expect(encodeQr("x".repeat(107))!.version).toBe(7);
    expect(encodeQr("x".repeat(180))!.version).toBe(9);
    expect(encodeQr("x".repeat(181))).toBeNull();
  });

  it.each([1, 14, 26, 60, 106, 107, 122, 123, 152, 153, 180])("round-trips %i bytes (format, RS, payload)", (len) => {
    const text = Array.from({ length: len }, (_, i) => "abcXYZ0129|%/:"[i % 14]).join("");
    const qr = encodeQr(text)!;
    expect(qr.size).toBe(qr.version * 4 + 17);
    const back = readQr(qr);
    expect(back.mask).toBe(qr.mask);
    expect(back.rsOk).toBe(true);
    expect(back.text).toBe(text);
    // Dark module and finder corners.
    expect(qr.modules[qr.size - 8]![8]).toBe(true);
    for (const [x, y] of [[0, 0], [qr.size - 1, 0], [0, qr.size - 1]] as const) expect(qr.modules[y]![x]).toBe(true);
  });

  it("every forced mask round-trips at version 7", () => {
    const text = "y".repeat(110);
    for (let m = 0; m < 8; m++) {
      const qr = encodeQr(text, m)!;
      expect(qr.version).toBe(7);
      expect(readQr(qr)).toEqual({ text, rsOk: true, mask: m });
    }
  });

  it("renders an SVG path with the quiet zone offset", () => {
    const qr = encodeQr("iris://x", 0)!;
    const d = qrSvgPath(qr, 4);
    expect(d.startsWith("M4 4h7v1h-7z")).toBe(true); // top row of the top-left finder
  });
});

describe("board link payload", () => {
  const CODE = "I1|H|P9|J9|B3|NWFMXCE|Gsxk9g3w|T2611181605|UAbcdefghijkl|CKT";

  it("builds <origin>/board?code=<percent-encoded code>", () => {
    expect(boardLinkPayload("https://iris.example/", "I1|S|C7K")).toBe("https://iris.example/board?code=I1%7CS%7CC7K");
    expect(boardLinkPayload("http://localhost:5173", " I1|S ")).toBe("http://localhost:5173/board?code=I1%7CS");
  });

  it("the longest status link on a long origin fits and round-trips", () => {
    const link = boardLinkPayload("https://iris-earthquake-hackathon.web.app", CODE);
    const qr = encodeQr(link)!;
    expect(qr).not.toBeNull();
    expect(readQr(qr).text).toBe(link);
    expect(readScannedText(readQr(qr).text)).toBe(CODE);
  });

  it("reads scanned text: board links, bare codes, junk", () => {
    expect(readScannedText("https://a.b/board?code=I1%7CS%7CC7K")).toBe("I1|S|C7K");
    expect(readScannedText("https://a.b/board?x=1&code=I1|S")).toBe("I1|S");
    expect(readScannedText("I1|S|C7K Ayse safe")).toBe("I1|S|C7K Ayse safe");
    expect(readScannedText("   ")).toBeNull();
    expect(readScannedText("https://a.b/board?code=%E0%A4%A")).toBeNull();
  });
});
