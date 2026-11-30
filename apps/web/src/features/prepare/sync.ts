/**
 * Optional family sync of the household plan. Stored at
 *   families/{familyId}/plan/household
 * (the family is the one joined on the board page; its id is the invite secret). Only run on a user
 * action, only when online. Medical notes are left out unless the user opted in. Every function is
 * null-safe and resolves to a typed result; nothing throws into the UI.
 *
 * The remote document is DATA written by other family members: it is re-validated with revivePlan()
 * (types, lengths, control characters) before it can replace anything locally, and only after the user
 * confirms.
 */
import { doc, getDoc, serverTimestamp, setDoc, type Firestore } from "firebase/firestore";
import { ensureSignedIn, getCurrentUser, getDb } from "../../firebase/index.ts";
import { loadFamily, type StoredFamily } from "../board/store.ts";
import { iso, nowIso, revivePlan, type HouseholdPlan } from "./store.ts";

export type PlanSyncFailure =
  | "no-firebase"
  | "no-auth"
  | "no-family"
  | "offline"
  | "denied"
  | "not-found"
  | "network"
  | "unknown";

export type PlanSyncResult<T> = { ok: true; value: T } | { ok: false; reason: PlanSyncFailure; detail?: string };

const PUSH_TIMEOUT_MS = 12_000;
const PULL_TIMEOUT_MS = 12_000;

function errCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
}

function failure(err: unknown): { ok: false; reason: PlanSyncFailure; detail?: string } {
  const code = errCode(err);
  const detail = err instanceof Error ? err.message : String(err);
  if (code === "permission-denied") return { ok: false, reason: "denied", detail };
  if (code === "not-found") return { ok: false, reason: "not-found", detail };
  if (code === "unavailable" || code === "deadline-exceeded" || code === "timeout") return { ok: false, reason: "network", detail };
  return { ok: false, reason: "unknown", detail };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "timeout" })), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

async function ready(): Promise<
  { ok: true; db: Firestore; uid: string; family: StoredFamily } | { ok: false; reason: PlanSyncFailure }
> {
  const db = getDb();
  if (!db) return { ok: false, reason: "no-firebase" };
  const family = loadFamily();
  if (!family) return { ok: false, reason: "no-family" };
  if (typeof navigator !== "undefined" && !navigator.onLine) return { ok: false, reason: "offline" };
  const user = getCurrentUser() ?? (await ensureSignedIn());
  if (!user) return { ok: false, reason: "no-auth" };
  return { ok: true, db, uid: user.uid, family };
}

export function currentFamily(): StoredFamily | null {
  return loadFamily();
}

export function isPlanSyncPossible(): boolean {
  return getDb() !== null;
}

/**
 * Meeting-point kinds used by the Android and iOS apps (`meetingPoints: [{kind, place, notes}]`).
 * The web plan keeps `meeting: {near, outside, assembly}`; both forms are written so every platform can read
 * a plan pushed from any other one.
 */
const MOBILE_MEETING_KINDS = [
  ["NEAR_HOME", "near"],
  ["OUTSIDE_AREA", "outside"],
  ["ASSEMBLY_AREA", "assembly"],
] as const;

function contactToRemote(c: HouseholdPlan["outOfArea"]): Record<string, unknown> {
  // `city` is the mobile name of the web `place` field.
  return { ...c, city: c.place };
}

/** Remote document shape (fields written by pushPlan). Superset of the Android/iOS shape. */
function toRemote(plan: HouseholdPlan, includeMedical: boolean, uid: string): Record<string, unknown> {
  return {
    v: 1,
    members: plan.members.map((m) => ({
      id: m.id,
      name: m.name,
      phone: m.phone,
      role: m.role,
      // Mobile apps show one free-text `notes` field per member.
      notes: m.role,
      ...(includeMedical && m.medical ? { medical: m.medical } : {}),
    })),
    meeting: { ...plan.meeting },
    meetingPoints: MOBILE_MEETING_KINDS.map(([kind, key]) => ({ kind, place: plan.meeting[key], notes: "" })),
    outOfArea: contactToRemote(plan.outOfArea),
    inCity: contactToRemote(plan.inCity),
    ...(includeMedical && plan.medical.notes ? { medical: { notes: plan.medical.notes } } : {}),
    bagLocation: plan.bagLocation,
    t: plan.updatedAt ?? nowIso(),
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
}

export async function pushPlan(
  plan: HouseholdPlan,
  includeMedical: boolean,
): Promise<PlanSyncResult<{ family: StoredFamily; at: string }>> {
  const r = await ready();
  if (!r.ok) return r;
  try {
    await withTimeout(setDoc(doc(r.db, "families", r.family.id, "plan", "household"), toRemote(plan, includeMedical, r.uid)), PUSH_TIMEOUT_MS);
    return { ok: true, value: { family: r.family, at: nowIso() } };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Accept a plan pushed by the Android/iOS apps: `meetingPoints[]` -> `meeting`, member `notes` -> `role`,
 * contact `city` -> `place`. Web-shaped fields win when both are present. Output is still revived by revivePlan().
 */
function fromMobileShape(v: unknown): unknown {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return v;
  const rec = { ...(v as Record<string, unknown>) };
  const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
  if (!isRec(rec.meeting) && Array.isArray(rec.meetingPoints)) {
    const meeting: Record<string, unknown> = {};
    for (const p of rec.meetingPoints) {
      if (!isRec(p)) continue;
      const hit = MOBILE_MEETING_KINDS.find(([kind]) => kind === p.kind);
      if (hit && typeof p.place === "string") meeting[hit[1]] = p.place;
    }
    rec.meeting = meeting;
  }
  if (Array.isArray(rec.members)) {
    rec.members = rec.members.map((m) =>
      isRec(m) && typeof m.role !== "string" && typeof m.notes === "string" ? { ...m, role: m.notes } : m,
    );
  }
  for (const k of ["outOfArea", "inCity"] as const) {
    const c = rec[k];
    if (isRec(c) && typeof c.place !== "string" && typeof c.city === "string") rec[k] = { ...c, place: c.city };
  }
  return rec;
}

export interface RemotePlan {
  plan: HouseholdPlan;
  /** When the plan was last edited by whoever pushed it (UTC ISO), null if unknown. */
  t: string | null;
  /** True if the remote copy carries medical notes. */
  hasMedical: boolean;
  /** True if the pusher is this user. */
  mine: boolean;
}

export async function pullPlan(): Promise<PlanSyncResult<{ family: StoredFamily; remote: RemotePlan }>> {
  const r = await ready();
  if (!r.ok) return r;
  try {
    const snap = await withTimeout(getDoc(doc(r.db, "families", r.family.id, "plan", "household")), PULL_TIMEOUT_MS);
    if (!snap.exists()) return { ok: false, reason: "not-found" };
    const data: unknown = fromMobileShape(snap.data());
    const plan = revivePlan(data);
    const rec = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
    const t = iso(rec.t);
    plan.updatedAt = t;
    plan.reviewedAt = null;
    const hasMedical = !!plan.medical.notes || plan.members.some((m) => m.medical);
    return {
      ok: true,
      value: { family: r.family, remote: { plan, t, hasMedical, mine: rec.updatedBy === r.uid } },
    };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Merge a confirmed remote plan into the local one. Local medical notes are kept when the remote copy
 * has none (medical sync is opt-in, so their absence remotely does not mean "delete").
 */
export function adoptRemote(local: HouseholdPlan, remote: RemotePlan): HouseholdPlan {
  const localById = new Map(local.members.map((m) => [m.id, m]));
  const members = remote.plan.members.map((m) => ({
    ...m,
    medical: m.medical || localById.get(m.id)?.medical || "",
  }));
  return {
    ...remote.plan,
    members,
    medical: { notes: remote.plan.medical.notes || local.medical.notes },
    bagLocation: remote.plan.bagLocation || local.bagLocation,
    updatedAt: remote.t ?? nowIso(),
    reviewedAt: local.reviewedAt,
  };
}
