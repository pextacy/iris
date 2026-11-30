import type { Need, StatusState } from "../types.ts";

/** Codec version tag written as `I<VERSION>`. */
export const CODEC_VERSION = 1;
export const STATES: readonly StatusState[] = ["S", "H", "T", "I", "U"];
/** Canonical needs order. */
export const NEEDS_ORDER: readonly Need[] = ["W", "F", "M", "X", "C", "E"];
/** Tagged fields after the state, in mandatory order. `C` (CRC) always last. */
export const FIELD_ORDER = ["P", "J", "B", "N", "G", "T", "U"] as const;
export type FieldTag = (typeof FIELD_ORDER)[number];
export const NAME_MAX = 12;
export const GEOHASH_PRECISION = 7;
/** Max length of an encoded code. */
export const CODE_MAX_LENGTH = 60;
/** RFC 4648 base32 alphabet (used for the 2 CRC chars). */
export const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/** Standard geohash base32 alphabet. */
export const GEOHASH_ALPHABET = "0123456789bcdefghjkmnpqrstuvwxyz";
