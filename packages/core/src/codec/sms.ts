import { foldAscii } from "./fold.ts";

/** GSM-7 single-SMS budget. */
export const SMS_BUDGET = 160;

/**
 * Build the SMS body handed to the system composer: `<code> <human line>`.
 * The human line is ASCII-folded and truncated so the whole body fits one SMS (160 chars).
 * Non-normative helper (not covered by golden vectors).
 */
export function buildSmsBody(code: string, humanLine: string, budget: number = SMS_BUDGET): string {
  const line = foldAscii(humanLine).replace(/\s+/g, " ").trim();
  if (line === "") return code;
  const room = budget - code.length - 1;
  if (room <= 0) return code;
  return `${code} ${line.length > room ? line.slice(0, Math.max(0, room - 3)).trimEnd() + "..." : line}`;
}
