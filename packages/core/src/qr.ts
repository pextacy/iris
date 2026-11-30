/**
 * Self-contained QR Code Model 2 encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1-9
 * (up to 180 bytes). Enough for a `<origin>/board?code=<status code>` link, so a status can be shown as a QR and
 * scanned by another device with no connection. No dependency, no network: a port of
 * apps/android/.../feature/qr/QrEncoder.kt extended with versions 7-9 (unequal blocks + version information).
 */

export interface QrCode {
  version: number;
  mask: number;
  /** Modules per side (4 * version + 17); the quiet zone is not included. */
  size: number;
  /** modules[y][x], true = dark. */
  modules: boolean[][];
}

export const QR_MIN_VERSION = 1;
export const QR_MAX_VERSION = 9;

// Level M tables, index = version (0 unused).
const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292];
const EC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5];
const REMAINDER_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0];
/** Alignment pattern centre coordinates per version. */
const ALIGNMENT: number[][] = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

/** Level M in the format information ("00"). */
const EC_LEVEL_M_BITS = 0b00;

function checkVersion(v: number): void {
  if (!Number.isInteger(v) || v < QR_MIN_VERSION || v > QR_MAX_VERSION) throw new RangeError(`QR version ${v}`);
}

/** Data codewords for a version at level M. */
export function qrDataCodewords(version: number): number {
  checkVersion(version);
  return TOTAL_CODEWORDS[version]! - EC_PER_BLOCK[version]! * BLOCKS[version]!;
}

/** Max payload bytes in byte mode at level M (4-bit mode + 8-bit count header, versions 1-9). */
export function qrByteCapacity(version: number): number {
  return Math.floor((qrDataCodewords(version) * 8 - 12) / 8);
}

export const QR_MAX_BYTES = qrByteCapacity(QR_MAX_VERSION);

/** UTF-8 bytes of a string (no TextEncoder needed, so core stays lib-free). */
export function utf8Bytes(text: string): number[] {
  const out: number[] = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

// ---- Data ---------------------------------------------------------------------------------------------

/** Mode indicator, count, payload, terminator, bit padding, then 0xEC/0x11 pad codewords. */
export function qrDataCodewordsFor(data: readonly number[], version: number): number[] {
  const capacityBits = qrDataCodewords(version) * 8;
  const bits: number[] = [];
  const append = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  append(0b0100, 4);
  append(data.length, 8);
  for (const b of data) append(b & 0xff, 8);
  append(0, Math.min(4, capacityBits - bits.length));
  append(0, (8 - (bits.length % 8)) % 8);
  const out = new Array<number>(capacityBits / 8).fill(0);
  const filled = bits.length / 8;
  for (let i = 0; i < filled; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j]!;
    out[i] = v;
  }
  for (let i = filled; i < out.length; i++) out[i] = (i - filled) % 2 === 0 ? 0xec : 0x11;
  return out;
}

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

/** Reed-Solomon remainder over GF(256) (polynomial 0x11D) with generator roots alpha^0..alpha^(ecLen-1). */
export function qrReedSolomon(data: readonly number[], ecLen: number): number[] {
  const gen = new Array<number>(ecLen).fill(0);
  gen[ecLen - 1] = 1;
  let root = 1;
  for (let k = 0; k < ecLen; k++) {
    for (let j = 0; j < ecLen; j++) {
      gen[j] = gfMul(gen[j]!, root);
      if (j + 1 < ecLen) gen[j] = gen[j]! ^ gen[j + 1]!;
    }
    root = gfMul(root, 0x02);
  }
  const rem = new Array<number>(ecLen).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0]!;
    rem.shift();
    rem.push(0);
    for (let j = 0; j < ecLen; j++) rem[j] = rem[j]! ^ gfMul(gen[j]!, factor);
  }
  return rem;
}

/**
 * Split into blocks (short blocks first, long blocks one codeword longer), append Reed-Solomon codewords and
 * interleave.
 */
export function qrAddErrorCorrection(data: readonly number[], version: number): number[] {
  const blocks = BLOCKS[version]!;
  const ecLen = EC_PER_BLOCK[version]!;
  const shortLen = Math.floor(data.length / blocks);
  const longCount = data.length % blocks;
  const dataBlocks: number[][] = [];
  let k = 0;
  for (let b = 0; b < blocks; b++) {
    const len = shortLen + (b >= blocks - longCount ? 1 : 0);
    dataBlocks.push(data.slice(k, k + len));
    k += len;
  }
  const ecBlocks = dataBlocks.map((d) => qrReedSolomon(d, ecLen));
  const out: number[] = [];
  for (let i = 0; i <= shortLen; i++) for (const d of dataBlocks) if (i < d.length) out.push(d[i]!);
  for (let i = 0; i < ecLen; i++) for (const e of ecBlocks) out.push(e[i]!);
  return out;
}

// ---- Matrix -------------------------------------------------------------------------------------------

/** 15-bit format information for level M and `mask`: BCH(15,5) with generator 0x537, XOR 0x5412. */
export function qrFormatBits(mask: number): number {
  const data = (EC_LEVEL_M_BITS << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | (rem & 0x3ff)) ^ 0x5412;
}

/** 18-bit version information (versions >= 7): BCH(18,6) with generator 0x1F25. */
export function qrVersionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | (rem & 0xfff);
}

type Grid = boolean[][];

function grid(size: number): Grid {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

class Matrix {
  readonly modules: Grid;
  readonly fn: Grid;
  readonly size: number;
  constructor(size: number) {
    this.size = size;
    this.modules = grid(size);
    this.fn = grid(size);
  }
  set(x: number, y: number, dark: boolean): void {
    this.modules[y]![x] = dark;
    this.fn[y]![x] = true;
  }
}

function drawFinder(m: Matrix, cx: number, cy: number): void {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= m.size || y >= m.size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      m.set(x, y, d !== 2 && d !== 4);
    }
  }
}

function drawAlignment(m: Matrix, cx: number, cy: number): void {
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) m.set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
}

function drawFormatBits(m: Matrix, mask: number): void {
  const size = m.size;
  const bits = qrFormatBits(mask);
  const bit = (i: number) => ((bits >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) m.set(8, i, bit(i));
  m.set(8, 7, bit(6));
  m.set(8, 8, bit(7));
  m.set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) m.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) m.set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) m.set(8, size - 15 + i, bit(i));
  m.set(8, size - 8, true); // dark module
}

function drawVersionBits(m: Matrix, version: number): void {
  if (version < 7) return;
  const bits = qrVersionBits(version);
  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = m.size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    m.set(a, b, dark);
    m.set(b, a, dark);
  }
}

function drawFunctionPatterns(m: Matrix, version: number): void {
  const size = m.size;
  for (let i = 0; i < size; i++) {
    m.set(6, i, i % 2 === 0);
    m.set(i, 6, i % 2 === 0);
  }
  drawFinder(m, 3, 3);
  drawFinder(m, size - 4, 3);
  drawFinder(m, 3, size - 4);
  const pos = ALIGNMENT[version]!;
  const last = pos.length - 1;
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      // Skip the three corners occupied by finder patterns.
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      drawAlignment(m, pos[i]!, pos[j]!);
    }
  }
  drawFormatBits(m, 0); // reserve; real bits drawn after masking
  drawVersionBits(m, version);
}

/** Zigzag placement in 2-module columns from the bottom-right, skipping the vertical timing column. */
function drawCodewords(m: Matrix, codewords: readonly number[], version: number): void {
  const size = m.size;
  const dataBits = codewords.length * 8;
  const totalBits = dataBits + REMAINDER_BITS[version]!;
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let vert = 0; vert < size; vert++) {
      const y = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        if (m.fn[y]![x] || i >= totalBits) continue;
        m.modules[y]![x] = i < dataBits && ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
        i++;
      }
    }
  }
}

export function qrMaskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    case 7: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: throw new RangeError(`mask ${mask}`);
  }
}

function applyMask(modules: Grid, fn: Grid, mask: number): void {
  for (let y = 0; y < modules.length; y++) {
    for (let x = 0; x < modules.length; x++) if (!fn[y]![x] && qrMaskBit(mask, x, y)) modules[y]![x] = !modules[y]![x];
  }
}

/** Mask penalty score (ISO/IEC 18004 section 8.8.2). */
export function qrPenalty(m: Grid): number {
  const size = m.length;
  let score = 0;
  for (let line = 0; line < size; line++) {
    for (const horizontal of [true, false]) {
      const at = (i: number) => (horizontal ? m[line]![i]! : m[i]![line]!);
      let run = 1;
      for (let i = 1; i < size; i++) {
        if (at(i) === at(i - 1)) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
      for (let i = 0; i <= size - 7; i++) {
        const core = at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6);
        if (!core) continue;
        let before = true;
        let after = true;
        for (let k = 1; k <= 4; k++) {
          if (i - k >= 0 && at(i - k)) before = false;
          if (i + 6 + k < size && at(i + 6 + k)) after = false;
        }
        if (before) score += 40;
        if (after) score += 40;
      }
    }
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = m[y]![x];
      if (c === m[y]![x + 1] && c === m[y + 1]![x] && c === m[y + 1]![x + 1]) score += 3;
    }
  }
  let dark = 0;
  for (const row of m) for (const v of row) if (v) dark++;
  const total = size * size;
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
  return score;
}

/**
 * Encode bytes in the smallest version that fits. `mask` forces a mask pattern (0-7); by default the mask with
 * the lowest penalty is chosen. Returns null when the data does not fit version 9-M.
 */
export function encodeQrBytes(data: readonly number[], mask?: number): QrCode | null {
  if (mask !== undefined && (!Number.isInteger(mask) || mask < 0 || mask > 7)) throw new RangeError("mask must be 0-7");
  let version = 0;
  for (let v = QR_MIN_VERSION; v <= QR_MAX_VERSION; v++) {
    if (data.length <= qrByteCapacity(v)) {
      version = v;
      break;
    }
  }
  if (!version) return null;
  const codewords = qrAddErrorCorrection(qrDataCodewordsFor(data, version), version);
  const m = new Matrix(version * 4 + 17);
  drawFunctionPatterns(m, version);
  drawCodewords(m, codewords, version);

  let chosen = mask ?? 0;
  if (mask === undefined) {
    let best = Infinity;
    for (let k = 0; k < 8; k++) {
      const trial = new Matrix(m.size);
      for (let y = 0; y < m.size; y++) {
        trial.modules[y] = [...m.modules[y]!];
        trial.fn[y] = [...m.fn[y]!];
      }
      applyMask(trial.modules, trial.fn, k);
      drawFormatBits(trial, k);
      const p = qrPenalty(trial.modules);
      if (p < best) {
        best = p;
        chosen = k;
      }
    }
  }
  applyMask(m.modules, m.fn, chosen);
  drawFormatBits(m, chosen);
  return { version, mask: chosen, size: m.size, modules: m.modules };
}

/** Encode text as UTF-8 bytes. Returns null when it does not fit. */
export function encodeQr(text: string, mask?: number): QrCode | null {
  return encodeQrBytes(utf8Bytes(text), mask);
}

/** Rows as "1"/"0" strings (tests and debugging). */
export function qrRows(code: QrCode): string[] {
  return code.modules.map((row) => row.map((v) => (v ? "1" : "0")).join(""));
}

/**
 * SVG path data ("M x y h1 v1 h-1 z" per run of dark modules), offset by `quiet` modules of quiet zone.
 * Renderers draw it in a `viewBox="0 0 size+2*quiet size+2*quiet"` with shape-rendering crispEdges.
 */
export function qrSvgPath(code: QrCode, quiet = 4): string {
  const parts: string[] = [];
  for (let y = 0; y < code.size; y++) {
    let x = 0;
    while (x < code.size) {
      if (!code.modules[y]![x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < code.size && code.modules[y]![x]) x++;
      parts.push(`M${start + quiet} ${y + quiet}h${x - start}v1h-${x - start}z`);
    }
  }
  return parts.join("");
}

// ---- Board link payload -------------------------------------------------------------------------------

/**
 * The link a QR carries: `<origin>/board?code=<status code>`. The code is percent-encoded (`|` -> %7C) so every
 * scanner keeps it intact. `origin` must be an http(s) origin; a trailing slash is dropped.
 */
export function boardLinkPayload(origin: string, code: string): string {
  const o = String(origin ?? "").trim().replace(/\/+$/, "");
  return `${o}/board?code=${encodeURIComponent(String(code ?? "").trim())}`;
}

/**
 * Read a scanned QR text: a board link (any origin, `code` query parameter) or a bare status code text.
 * Returns the text to prefill the board's add field, or null when nothing usable is in it.
 */
export function readScannedText(raw: string): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const m = /[?&]code=([^&#\s]*)/.exec(s);
  if (m) {
    try {
      const v = decodeURIComponent(m[1]!.replace(/\+/g, " ")).trim();
      return v || null;
    } catch {
      return null;
    }
  }
  return s.length > 2000 ? s.slice(0, 2000) : s;
}
