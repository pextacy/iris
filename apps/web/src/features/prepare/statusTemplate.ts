/**
 * Pre-filled "I'm safe" status for the out-of-area contact. The code is built by the deterministic codec
 * at the moment the user taps (so its time is current), and the system SMS composer is opened with the
 * body filled in. Iris never sends anything itself and never adds location here.
 */
import { encodeStatus, foldName, isoMinuteFromDate, type Lang, type StatusFields } from "@iris/core";
import { buildFittingSms, humanLine } from "../compose/sms.ts";

export interface SafeTemplateInput {
  name: string;
  /** People with me, 0-9 (null = leave out). */
  people: number | null;
  lang: Lang;
  now?: Date;
}

export type SafeTemplate = { ok: true; code: string; body: string } | { ok: false; message: string };

export function buildSafeTemplate(input: SafeTemplateInput): SafeTemplate {
  const name = foldName(input.name);
  const fields: StatusFields = {
    state: "S",
    needs: [],
    t: isoMinuteFromDate(input.now ?? new Date()),
    ...(name ? { name } : {}),
    ...(input.people != null && Number.isInteger(input.people) && input.people >= 0 && input.people <= 9
      ? { people: input.people }
      : {}),
  };
  const enc = encodeStatus(fields);
  if (!enc.ok) return { ok: false, message: enc.message };
  const { body } = buildFittingSms(enc.code, humanLine(fields, input.lang));
  return { ok: true, code: enc.code, body };
}

/** sms: URI to one recipient with a prefilled body (works with Android and iOS composers). */
export function smsToHref(phone: string, body: string): string {
  const to = phone.replace(/[^0-9+]/g, "");
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}
