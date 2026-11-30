import { BASE32_ALPHABET } from "./constants.ts";

/**
 * CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no input/output reflection, xorout 0x0000.
 * Check value: crc16("123456789") === 0x29B1.
 * Input must be ASCII (each char code 0x00-0x7F is one byte).
 */
export function crc16CcittFalse(ascii: string): number {
  let crc = 0xffff;
  for (let i = 0; i < ascii.length; i++) {
    crc ^= (ascii.charCodeAt(i) & 0xff) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/** ASCII-only uppercase (a-z -> A-Z), leaving every other char untouched. */
export function asciiUpper(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 0x61 && c <= 0x7a ? String.fromCharCode(c - 0x20) : s[i];
  }
  return out;
}

/**
 * The 2 CRC chars for a code prefix (everything before `|C`).
 * crc = crc16(asciiUpper(prefix)); v = crc >> 6 (top 10 bits);
 * chars = ALPHA[(v >> 5) & 31] + ALPHA[v & 31] with the RFC 4648 alphabet.
 */
export function crcChars(prefix: string): string {
  const v = crc16CcittFalse(asciiUpper(prefix)) >> 6;
  return BASE32_ALPHABET[(v >> 5) & 31]! + BASE32_ALPHABET[v & 31]!;
}
