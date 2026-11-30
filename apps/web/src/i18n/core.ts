/**
 * Tiny i18n. Each feature owns a namespace file src/i18n/<feature>.ts:
 *
 *   export const composeMessages = defineMessages({
 *     tr: { title: "Durum yaz" },
 *     en: { title: "Write status" },
 *   });
 *
 * and uses it with `const t = useT(composeMessages); t("title")`. `{name}` placeholders are filled from
 * the second argument: t("count", { n: 3 }). TypeScript forces en to have exactly the tr keys.
 */
import type { Lang } from "@iris/core";

export type { Lang };
export const LANGS: readonly Lang[] = ["tr", "en"] as const;

export interface Messages<K extends string> {
  tr: Record<K, string>;
  en: Record<K, string>;
}

export function defineMessages<const T extends Record<string, string>>(m: {
  tr: T;
  en: Record<keyof T & string, string>;
}): Messages<keyof T & string> {
  return m as Messages<keyof T & string>;
}

export type TFn<K extends string> = (key: K, vars?: Record<string, string | number>) => string;

export function format(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole,
  );
}

export function translator<K extends string>(messages: Messages<K>, lang: Lang): TFn<K> {
  const table = messages[lang];
  const fallback = messages.en;
  return (key, vars) => format(table[key] ?? fallback[key] ?? key, vars);
}
