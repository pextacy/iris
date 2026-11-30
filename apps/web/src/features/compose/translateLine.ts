/**
 * Optional translated human line for the SMS (online only, Remote Config feature_translate).
 * Only the readable line is sent (fenced as DATA by the translate prompt); the I1 status code never leaves the
 * device for this and is never changed. Output is validated (parseTranslateOutput) and ASCII-folded.
 */
import { runTranslate } from "../digest/run.ts";
import { TARGET_LANGUAGES, type TargetLanguage } from "../digest/logic.ts";
import { foldTranslatedLine } from "./sms.ts";

/** Latin-script family languages whose text survives ASCII folding into a GSM-7 SMS. */
const LATIN = new Set(["tr", "en", "kmr", "az", "de", "fr", "es"]);
export const SMS_TARGET_LANGUAGES: readonly TargetLanguage[] = TARGET_LANGUAGES.filter((l) => LATIN.has(l.code));

export type TranslateLineOutcome =
  | { ok: true; text: string; source: "on-device" | "cloud"; lang: string; forLine: string }
  | { ok: false; reason: "failed" | "not-sms-safe" | "aborted" };

export async function translateHumanLine(line: string, target: TargetLanguage, signal?: AbortSignal): Promise<TranslateLineOutcome> {
  const res = await runTranslate(line, { target, signal });
  if (!res.ok) return { ok: false, reason: res.kind === "aborted" ? "aborted" : "failed" };
  const folded = foldTranslatedLine(res.text, line);
  if (!folded) return { ok: false, reason: "not-sms-safe" };
  return { ok: true, text: folded, source: res.source, lang: target.code, forLine: line };
}
