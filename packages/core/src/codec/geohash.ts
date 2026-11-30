import { GEOHASH_ALPHABET, GEOHASH_PRECISION } from "./constants.ts";

/**
 * Standard geohash encoding (Niemeyer). Bits alternate starting with longitude;
 * each step bisects the interval and emits 1 when value >= mid.
 */
export function encodeGeohash(lat: number, lon: number, precision: number = GEOHASH_PRECISION): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    throw new RangeError("lat/lon out of range");
  }
  let latMin = -90, latMax = 90, lonMin = -180, lonMax = 180;
  let hash = "";
  let bit = 0;
  let ch = 0;
  let even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lonMin + lonMax) / 2;
      if (lon >= mid) { ch = (ch << 1) | 1; lonMin = mid; } else { ch = ch << 1; lonMax = mid; }
    } else {
      const mid = (latMin + latMax) / 2;
      if (lat >= mid) { ch = (ch << 1) | 1; latMin = mid; } else { ch = ch << 1; latMax = mid; }
    }
    even = !even;
    if (++bit === 5) {
      hash += GEOHASH_ALPHABET[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export interface GeohashBox {
  /** Cell centre. */
  lat: number;
  lon: number;
  /** Half-height / half-width of the cell in degrees. */
  latErr: number;
  lonErr: number;
}

/** True if `hash` is non-empty and only uses geohash alphabet chars (case-insensitive). */
export function isGeohash(hash: string): boolean {
  if (hash.length === 0) return false;
  for (const c of hash.toLowerCase()) if (!GEOHASH_ALPHABET.includes(c)) return false;
  return true;
}

/** Decode a geohash to its cell centre and error. Throws on invalid chars. */
export function decodeGeohash(hash: string): GeohashBox {
  if (!isGeohash(hash)) throw new RangeError("invalid geohash");
  let latMin = -90, latMax = 90, lonMin = -180, lonMax = 180;
  let even = true;
  for (const c of hash.toLowerCase()) {
    const idx = GEOHASH_ALPHABET.indexOf(c);
    for (let b = 4; b >= 0; b--) {
      const on = (idx >> b) & 1;
      if (even) {
        const mid = (lonMin + lonMax) / 2;
        if (on) lonMin = mid; else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (on) latMin = mid; else latMax = mid;
      }
      even = !even;
    }
  }
  return {
    lat: (latMin + latMax) / 2,
    lon: (lonMin + lonMax) / 2,
    latErr: (latMax - latMin) / 2,
    lonErr: (lonMax - lonMin) / 2,
  };
}
