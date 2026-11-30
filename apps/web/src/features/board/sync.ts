/**
 * Firestore side of the family board. Model:
 *   families/{familyId}                      {name, createdAt, members:[uid]}
 *   families/{familyId}/statuses/{personKey} {code, state, people?, injured?, building?, needs, geohash?, t, name,
 *                                             updatedBy, updatedAt}
 * The familyId (auto id) is the invite code. Every function here is null-safe: with Firebase off
 * (placeholder config) or signed out they resolve to a typed failure, never throw.
 * Incoming docs are DATA: only `code` is trusted, and only after the deterministic codec decodes it.
 */
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Firestore,
  type Unsubscribe,
} from "firebase/firestore";
import { decodeStatus, entryFromFields, personKeyFor, type BoardEntry, type StatusFields } from "@iris/core";
import { ensureSignedIn, getCurrentUser, getDb } from "../../firebase/index.ts";

export type SyncFailure =
  | "no-firebase"
  | "no-auth"
  | "not-found"
  | "denied"
  | "invalid"
  | "network"
  | "unknown";

export type SyncResult<T> = { ok: true; value: T } | { ok: false; reason: SyncFailure; detail?: string };

function errCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
}

function failure(err: unknown): { ok: false; reason: SyncFailure; detail?: string } {
  const code = errCode(err);
  const detail = err instanceof Error ? err.message : String(err);
  if (code === "permission-denied") return { ok: false, reason: "denied", detail };
  if (code === "not-found") return { ok: false, reason: "not-found", detail };
  if (code === "unavailable" || code === "deadline-exceeded") return { ok: false, reason: "network", detail };
  if (code === "invalid-argument") return { ok: false, reason: "invalid", detail };
  return { ok: false, reason: "unknown", detail };
}

async function ready(): Promise<{ ok: true; db: Firestore; uid: string } | { ok: false; reason: SyncFailure }> {
  const db = getDb();
  if (!db) return { ok: false, reason: "no-firebase" };
  const user = getCurrentUser() ?? (await ensureSignedIn());
  if (!user) return { ok: false, reason: "no-auth" };
  return { ok: true, db, uid: user.uid };
}

export function isFirestoreAvailable(): boolean {
  return getDb() !== null;
}

/** Create a family with an auto-generated id (the invite secret). Needs a connection to be confirmed. */
export async function createFamily(name: string): Promise<SyncResult<{ id: string; name: string }>> {
  const r = await ready();
  if (!r.ok) return r;
  const clean = name.trim().slice(0, 60) || "Iris";
  try {
    const ref = await addDoc(collection(r.db, "families"), {
      name: clean,
      createdAt: serverTimestamp(),
      members: [r.uid],
    });
    return { ok: true, value: { id: ref.id, name: clean } };
  } catch (err) {
    return failure(err);
  }
}

/**
 * Join with an invite code: add exactly our own uid to members (the only change the rules allow a
 * non-member). Then read the family name (readable once we are a member).
 */
export async function joinFamily(id: string): Promise<SyncResult<{ id: string; name: string }>> {
  const r = await ready();
  if (!r.ok) return r;
  const ref = doc(r.db, "families", id);
  try {
    await updateDoc(ref, { members: arrayUnion(r.uid) });
  } catch (err) {
    return failure(err);
  }
  try {
    const snap = await getDoc(ref);
    const n = snap.get("name");
    return { ok: true, value: { id, name: typeof n === "string" ? n.slice(0, 60) : "" } };
  } catch {
    return { ok: true, value: { id, name: "" } };
  }
}

/** Leave: remove our uid; the last member deletes the family instead (rules require that). */
export async function leaveFamily(id: string, memberCount: number | null): Promise<SyncResult<null>> {
  const r = await ready();
  if (!r.ok) return r;
  const ref = doc(r.db, "families", id);
  try {
    if (memberCount === 1) await deleteDoc(ref);
    else await updateDoc(ref, { members: arrayRemove(r.uid) });
    return { ok: true, value: null };
  } catch (err) {
    return failure(err);
  }
}

export interface FamilyMeta {
  name: string;
  memberCount: number;
  isMember: boolean;
}

export interface RemoteRow {
  entry: BoardEntry;
  /** Local write not yet acknowledged by the server (offline queue). */
  pending: boolean;
}

export interface FamilyListeners {
  onMeta: (meta: FamilyMeta | null) => void;
  onStatuses: (rows: RemoteRow[], fromCache: boolean) => void;
  onError: (reason: SyncFailure) => void;
}

function tsToIso(v: unknown): string | undefined {
  if (v instanceof Timestamp) return v.toDate().toISOString();
  return undefined;
}

/**
 * Live subscription to a family (meta + statuses). Firestore's persistent cache serves the last known
 * snapshot offline; pending (unsynced) writes are flagged. Returns an unsubscribe function.
 */
export function subscribeFamily(id: string, l: FamilyListeners): Unsubscribe {
  const db = getDb();
  if (!db) {
    l.onError("no-firebase");
    return () => {};
  }
  const uid = getCurrentUser()?.uid ?? null;
  const unsubs: Unsubscribe[] = [];
  try {
    unsubs.push(
      onSnapshot(
        doc(db, "families", id),
        (snap) => {
          if (!snap.exists()) {
            l.onMeta(null);
            return;
          }
          const members = snap.get("members");
          const list = Array.isArray(members) ? members.filter((m): m is string => typeof m === "string") : [];
          const name = snap.get("name");
          l.onMeta({
            name: typeof name === "string" ? name.slice(0, 60) : "",
            memberCount: list.length,
            isMember: uid ? list.includes(uid) : true,
          });
        },
        (err) => l.onError(failure(err).reason),
      ),
    );
    unsubs.push(
      onSnapshot(
        collection(db, "families", id, "statuses"),
        { includeMetadataChanges: true },
        (snap) => {
          const rows: RemoteRow[] = [];
          snap.forEach((d) => {
            const code = d.get("code");
            if (typeof code !== "string") return;
            const res = decodeStatus(code);
            if (!res.ok) return;
            const entry = entryFromFields(res.fields, res.code, "firestore", tsToIso(d.get("updatedAt")));
            // The doc id is the person key (written by personKeyFor); keep it so rows line up across devices.
            entry.personKey = d.id;
            const by = d.get("updatedBy");
            if (typeof by === "string") entry.updatedBy = by;
            rows.push({ entry, pending: d.metadata.hasPendingWrites });
          });
          l.onStatuses(rows, snap.metadata.fromCache);
        },
        (err) => l.onError(failure(err).reason),
      ),
    );
  } catch (err) {
    l.onError(failure(err).reason);
  }
  return () => {
    for (const u of unsubs) u();
  };
}

/** Exact document shape accepted by firestore.rules (no `origin`, no history, needs as a string). */
function statusDoc(fields: StatusFields, code: string, uid: string): Record<string, unknown> {
  const d: Record<string, unknown> = {
    code,
    state: fields.state,
    needs: fields.needs.join(""),
    t: fields.t,
    name: fields.name ?? "",
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (fields.people != null) d.people = Math.trunc(fields.people);
  if (fields.injured != null) d.injured = Math.trunc(fields.injured);
  if (fields.building != null) d.building = Math.trunc(fields.building);
  if (fields.geohash) d.geohash = fields.geohash;
  return d;
}

/** Firestore doc id for the user's own unnamed status (matches iOS/Android "u-<uid>"). */
export function ownUnnamedDocId(uid: string): string {
  return `u-${uid}`;
}

/**
 * Publish one status code to the family. The local board already applied latest-T-wins, and the rules
 * reject an older `t` on the server (PERMISSION_DENIED), which the caller shows as "kept the newer status".
 * Offline, the write is queued by Firestore and the returned promise only settles once the server answers;
 * `queued` resolves as soon as the write is accepted locally.
 */
export async function publishStatus(
  familyId: string,
  code: string,
  opts: { mine?: boolean } = {},
): Promise<SyncResult<{ personKey: string; settled: Promise<SyncResult<null>> }>> {
  const r = await ready();
  if (!r.ok) return r;
  const res = decodeStatus(code);
  if (!res.ok) return { ok: false, reason: "invalid", detail: res.message };
  const key = personKeyFor(res.fields, res.code);
  // The user's own unnamed status would get "anon-<crc>", a new key on every update; write it under the
  // stable id "u-<uid>" so each update replaces the last one (same as iOS and Android).
  const personKey = opts.mine && key.startsWith("anon-") ? ownUnnamedDocId(r.uid) : key;
  try {
    const write = setDoc(doc(r.db, "families", familyId, "statuses", personKey), statusDoc(res.fields, res.code, r.uid));
    const settled: Promise<SyncResult<null>> = write.then(
      () => ({ ok: true, value: null }),
      (err: unknown) => failure(err),
    );
    return { ok: true, value: { personKey, settled } };
  } catch (err) {
    return failure(err);
  }
}
