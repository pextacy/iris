/**
 * Pure rules for accepting a Remote Config prompt template (`prompt_<id>`, JSON in the spec/prompts format)
 * over the bundled spec/prompts/<id>.json, and for comparing the bundled guide pack version with Remote Config
 * `guides_version`. Mirrors apps/android firebase/PromptRepository.kt (PromptSelection) and GuidesVersionCheck.kt.
 *
 * A remote template replaces the bundled one only when ALL of these hold:
 *  - `prompts_version` is a dotted number strictly newer than the bundled template's `version`;
 *  - the remote JSON parses to an object whose `id` equals the requested id;
 *  - `system` and `user_template` are non-blank strings and `system` has no `{{data:...}}` placeholder;
 *  - `user_template` keeps at least one `{{data:...}}` fence and uses only placeholders the bundled template
 *    uses (so untrusted text stays fenced and rendering never misses a variable);
 *  - `output_schema` is deep-equal to the bundled one (replies are validated against the bundled schema).
 * Anything else falls back to the bundled template. Never throws.
 */
import type { PromptTemplate } from "./prompts.ts";

export type PromptOrigin = "bundled" | "remote";

const PLACEHOLDER_RE = /\{\{\s*(data:)?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;
const NUMERIC_VERSION = /^\d+(\.\d+)*$/;

/**
 * Compare dotted numeric versions ("2" > "1.9", "1.10" > "1.9", "1.0" == "1").
 * Returns null when either side is not a dotted number, so a malformed version is never "newer".
 */
export function compareVersions(a: string, b: string): number | null {
  const x = String(a ?? "").trim();
  const y = String(b ?? "").trim();
  if (!NUMERIC_VERSION.test(x) || !NUMERIC_VERSION.test(y)) return null;
  const xs = x.split(".").map((p) => p.replace(/^0+/, "") || "0");
  const ys = y.split(".").map((p) => p.replace(/^0+/, "") || "0");
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    const p = xs[i] ?? "0";
    const q = ys[i] ?? "0";
    // Length first, then digits: unbounded integers never overflow.
    const c = p.length !== q.length ? p.length - q.length : p < q ? -1 : p > q ? 1 : 0;
    if (c !== 0) return c < 0 ? -1 : 1;
  }
  return 0;
}

export function isNewerVersion(remote: string, bundled: string): boolean {
  return (compareVersions(remote, bundled) ?? 0) > 0;
}

function placeholders(text: string): { data: Set<string>; plain: Set<string> } {
  const data = new Set<string>();
  const plain = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER_RE)) (m[1] ? data : plain).add(m[2]!);
  return { data, plain };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => deepEqual(v, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao);
  const bk = Object.keys(bo);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && deepEqual(ao[k], bo[k]));
}

function parseObject(raw: unknown): Record<string, unknown> | null {
  let v = raw;
  if (typeof raw === "string") {
    if (raw.trim() === "") return null;
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const nonBlank = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/**
 * The remote template (parsed) when `remote` is a valid replacement for `bundled` (version not checked here),
 * otherwise null.
 */
export function validRemotePrompt(id: string, remote: unknown, bundled: PromptTemplate): PromptTemplate | null {
  const r = parseObject(remote);
  if (!r || r.id !== id || !bundled || bundled.id !== id) return null;
  if (!nonBlank(r.system) || !nonBlank(r.user_template)) return null;
  const sys = placeholders(r.system);
  if (sys.data.size > 0) return null;
  const user = placeholders(r.user_template);
  if (user.data.size === 0) return null;
  const bSys = placeholders(bundled.system);
  const bUser = placeholders(bundled.user_template);
  for (const d of user.data) if (!bUser.data.has(d)) return null;
  const allowedPlain = new Set([...bSys.plain, ...bUser.plain]);
  for (const p of [...user.plain, ...sys.plain]) if (!allowedPlain.has(p)) return null;
  if (!deepEqual(r.output_schema, bundled.output_schema)) return null;
  return {
    id: bundled.id,
    version: typeof r.version === "string" && r.version.trim() ? r.version : bundled.version,
    system: r.system,
    user_template: r.user_template,
    ...(bundled.output_schema ? { output_schema: bundled.output_schema } : {}),
  };
}

/**
 * Pick the template for `id`: the remote one only when `promptsVersion` is newer than the bundled version and
 * the remote JSON validates; otherwise the bundled template.
 */
export function selectPrompt(
  id: string,
  bundled: PromptTemplate,
  promptsVersion: string | null | undefined,
  remoteText: unknown,
): { template: PromptTemplate; origin: PromptOrigin } {
  if (remoteText == null || remoteText === "" || !isNewerVersion(String(promptsVersion ?? ""), bundled.version)) {
    return { template: bundled, origin: "bundled" };
  }
  const remote = validRemotePrompt(id, remoteText, bundled);
  return remote ? { template: remote, origin: "remote" } : { template: bundled, origin: "bundled" };
}

/** Result of comparing the stored guide pack(s) with Remote Config `guides_version`. */
export type GuidesVersionStatus =
  | { kind: "unknown" }
  | { kind: "current"; version: string }
  /** Non-blocking: answers keep quoting the bundled pack; the notice only says another pack exists. */
  | { kind: "differs"; bundled: string; latest: string };

export function compareGuidesVersion(bundled: string | null | undefined, remote: string | null | undefined): GuidesVersionStatus {
  const b = String(bundled ?? "").trim();
  const r = String(remote ?? "").trim();
  if (!b || !r) return { kind: "unknown" };
  return b === r ? { kind: "current", version: b } : { kind: "differs", bundled: b, latest: r };
}

/** One status for several packs: the first that differs, else current, else unknown. */
export function compareGuidesVersions(
  bundled: ReadonlyArray<string | null | undefined>,
  remote: string | null | undefined,
): GuidesVersionStatus {
  const all = bundled.map((b) => compareGuidesVersion(b, remote));
  return all.find((s) => s.kind === "differs") ?? all.find((s) => s.kind === "current") ?? { kind: "unknown" };
}
