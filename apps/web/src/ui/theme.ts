import { readLocal, STORAGE_KEYS, writeLocal } from "../firebase/storage.ts";

export type ThemePref = "system" | "light" | "dark";

export function getThemePref(): ThemePref {
  const v = readLocal(STORAGE_KEYS.theme);
  return v === "light" || v === "dark" ? v : "system";
}

export function applyTheme(pref: ThemePref): void {
  const root = document.documentElement;
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
}

export function setThemePref(pref: ThemePref): void {
  writeLocal(STORAGE_KEYS.theme, pref === "system" ? null : pref);
  applyTheme(pref);
}
