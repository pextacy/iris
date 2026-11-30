/**
 * Prepare mode state, stored only in this browser (localStorage, wrapped so blocked storage never throws).
 * Every value read back is re-validated and clipped, so a tampered or old value cannot break the page.
 * Firestore sync (sync.ts) is optional and only ever triggered by the user.
 */
import { useCallback, useEffect, useState } from "react";
import type { Lang } from "@iris/core";
import { readLocal, writeLocal } from "../../firebase/storage.ts";

export const PREPARE_KEY = "iris.prepare.v1";

export const LIMITS = {
  name: 60,
  phone: 30,
  role: 40,
  short: 120,
  text: 500,
  members: 20,
  custom: 40,
} as const;

export interface PlanMember {
  id: string;
  name: string;
  phone: string;
  /** Free text: relationship / role ("annem", "neighbour"). */
  role: string;
  /** Per-person medical notes (medication, allergies, devices). Local unless the user opts in to sync. */
  medical: string;
}

export interface PlanContact {
  name: string;
  phone: string;
  /** City or place of the contact (out-of-area should be outside the region). */
  place: string;
}

export interface MeetingPoints {
  /** Near home (e.g. the park across the street). */
  near: string;
  /** Outside the neighbourhood, in case home is unreachable. */
  outside: string;
  /** Official assembly area (looked up by the user, e.g. via e-Devlet in Türkiye). */
  assembly: string;
}

export interface HouseholdMedical {
  /** Household-level notes: medication, allergies, equipment, mobility. */
  notes: string;
}

export interface HouseholdPlan {
  members: PlanMember[];
  meeting: MeetingPoints;
  outOfArea: PlanContact;
  inCity: PlanContact;
  medical: HouseholdMedical;
  /** Where the go-bag is kept. */
  bagLocation: string;
  /** UTC ISO of the last local change, null if never edited. */
  updatedAt: string | null;
  /** UTC ISO of the last "I reviewed this plan" confirmation. */
  reviewedAt: string | null;
}

export interface CustomItem {
  id: string;
  label: string;
  done: boolean;
}

export interface PrepareState {
  plan: HouseholdPlan;
  /** Checked go-bag item ids per language (ids are language-specific). */
  checked: Record<Lang, string[]>;
  custom: CustomItem[];
  sync: {
    includeMedical: boolean;
    lastPushedAt: string | null;
    lastPulledAt: string | null;
  };
}

export function emptyContact(): PlanContact {
  return { name: "", phone: "", place: "" };
}

export function emptyPlan(): HouseholdPlan {
  return {
    members: [],
    meeting: { near: "", outside: "", assembly: "" },
    outOfArea: emptyContact(),
    inCity: emptyContact(),
    medical: { notes: "" },
    bagLocation: "",
    updatedAt: null,
    reviewedAt: null,
  };
}

export function emptyState(): PrepareState {
  return {
    plan: emptyPlan(),
    checked: { tr: [], en: [] },
    custom: [],
    sync: { includeMedical: false, lastPushedAt: null, lastPulledAt: null },
  };
}

export function newId(): string {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID().slice(0, 12);
  } catch {
    /* fall through */
  }
  return Math.random().toString(36).slice(2, 14);
}

// ---- revive (tolerant parsing of untrusted stored / remote JSON) --------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** String field, control characters removed, clipped. */
export function str(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max);
}

/** Phone numbers: keep digits, spaces, + ( ) - only. */
export function cleanPhone(v: unknown): string {
  return str(v, LIMITS.phone).replace(/[^0-9+()\-\s]/g, "");
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

export function iso(v: unknown): string | null {
  return typeof v === "string" && ISO_RE.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
}

function reviveContact(v: unknown): PlanContact {
  if (!isRecord(v)) return emptyContact();
  return { name: str(v.name, LIMITS.name), phone: cleanPhone(v.phone), place: str(v.place, LIMITS.short) };
}

function reviveMember(v: unknown): PlanMember | null {
  if (!isRecord(v)) return null;
  const id = typeof v.id === "string" && /^[A-Za-z0-9-]{1,40}$/.test(v.id) ? v.id : newId();
  return {
    id,
    name: str(v.name, LIMITS.name),
    phone: cleanPhone(v.phone),
    role: str(v.role, LIMITS.role),
    medical: str(v.medical, LIMITS.text),
  };
}

export function revivePlan(v: unknown): HouseholdPlan {
  const base = emptyPlan();
  if (!isRecord(v)) return base;
  const seen = new Set<string>();
  const members = Array.isArray(v.members)
    ? v.members
        .map(reviveMember)
        .filter((m): m is PlanMember => {
          if (!m || seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        })
        .slice(0, LIMITS.members)
    : [];
  const meeting = isRecord(v.meeting) ? v.meeting : {};
  return {
    members,
    meeting: {
      near: str(meeting.near, LIMITS.short),
      outside: str(meeting.outside, LIMITS.short),
      assembly: str(meeting.assembly, LIMITS.short),
    },
    outOfArea: reviveContact(v.outOfArea),
    inCity: reviveContact(v.inCity),
    medical: { notes: str(isRecord(v.medical) ? v.medical.notes : "", LIMITS.text) },
    bagLocation: str(v.bagLocation, LIMITS.short),
    updatedAt: iso(v.updatedAt),
    reviewedAt: iso(v.reviewedAt),
  };
}

function reviveIds(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === "string" && x.length <= 40))].slice(0, 200);
}

export function reviveState(v: unknown): PrepareState {
  const base = emptyState();
  if (!isRecord(v)) return base;
  const checked = isRecord(v.checked) ? v.checked : {};
  const sync = isRecord(v.sync) ? v.sync : {};
  const custom = Array.isArray(v.custom)
    ? v.custom
        .filter(isRecord)
        .map((c) => ({
          id: typeof c.id === "string" && c.id.length <= 40 ? c.id : newId(),
          label: str(c.label, LIMITS.short).trim(),
          done: c.done === true,
        }))
        .filter((c) => c.label.length > 0)
        .slice(0, LIMITS.custom)
    : [];
  return {
    plan: revivePlan(v.plan),
    checked: { tr: reviveIds(checked.tr), en: reviveIds(checked.en) },
    custom,
    sync: {
      includeMedical: sync.includeMedical === true,
      lastPushedAt: iso(sync.lastPushedAt),
      lastPulledAt: iso(sync.lastPulledAt),
    },
  };
}

export function loadPrepare(): PrepareState {
  const raw = readLocal(PREPARE_KEY);
  if (!raw) return emptyState();
  try {
    return reviveState(JSON.parse(raw) as unknown);
  } catch {
    return emptyState();
  }
}

export function savePrepare(s: PrepareState): void {
  writeLocal(PREPARE_KEY, JSON.stringify(s));
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** True if the plan has anything worth printing or syncing. */
export function planHasContent(p: HouseholdPlan): boolean {
  return (
    p.members.some((m) => m.name || m.phone) ||
    !!(p.meeting.near || p.meeting.outside || p.meeting.assembly) ||
    !!(p.outOfArea.name || p.outOfArea.phone) ||
    !!(p.inCity.name || p.inCity.phone) ||
    !!p.medical.notes ||
    !!p.bagLocation
  );
}

/** Plans should be reviewed every six months (AFAD guidance, tr-afad-045). */
export const REVIEW_INTERVAL_DAYS = 182;

export function reviewDue(p: HouseholdPlan, now: number = Date.now()): boolean {
  if (!planHasContent(p)) return false;
  const ref = p.reviewedAt ?? p.updatedAt;
  if (!ref) return false;
  return now - Date.parse(ref) > REVIEW_INTERVAL_DAYS * 86_400_000;
}

/**
 * React state bound to localStorage, kept in sync across tabs via the `storage` event.
 * `update` receives the previous state and returns the next one.
 */
export function usePrepareState(): [PrepareState, (fn: (s: PrepareState) => PrepareState) => void] {
  const [state, setState] = useState<PrepareState>(loadPrepare);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREPARE_KEY) setState(loadPrepare());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const update = useCallback((fn: (s: PrepareState) => PrepareState) => {
    setState((prev) => {
      const next = fn(prev);
      savePrepare(next);
      return next;
    });
  }, []);

  return [state, update];
}

/** Helper for plan edits: applies the change and stamps updatedAt. */
export function editPlan(s: PrepareState, fn: (p: HouseholdPlan) => HouseholdPlan): PrepareState {
  return { ...s, plan: { ...fn(s.plan), updatedAt: nowIso() } };
}
