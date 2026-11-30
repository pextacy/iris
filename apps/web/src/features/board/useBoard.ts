/**
 * Board state: the localStorage board is the single source shown on screen. Pasted SMS, the user's own
 * status and Firestore snapshots are all merged into it with the core rule (latest `t` wins, ties keep the
 * existing row), so the board is complete offline and survives reloads with Firestore off.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  asciiUpper,
  mergeBoardWithHistory,
  parseIsoToUtcMinute,
  scanMessages,
  type BoardEntry,
  type BoardOrigin,
  type InvalidCode,
} from "@iris/core";
import { useOnline } from "../../hooks/useOnline.ts";
import { ensureSignedIn, getDb, useFirebaseStatus } from "../../firebase/index.ts";
import {
  BOARD_KEYS,
  loadBoard,
  loadFamily,
  readLastStatus,
  saveBoard,
  saveFamily,
  type StoredBoard,
  type StoredFamily,
} from "./store.ts";
import {
  createFamily,
  joinFamily,
  leaveFamily,
  ownUnnamedDocId,
  publishStatus,
  subscribeFamily,
  type FamilyMeta,
  type RemoteRow,
  type SyncFailure,
  type SyncResult,
} from "./sync.ts";

export type SyncState = "off" | "connecting" | "live" | "cached" | "error";
export type RowSync = "none" | "local" | "pending" | "synced";

export interface ImportSummary {
  found: number;
  changed: number;
  invalid: number;
}

export interface PublishSummary {
  sent: number;
  rejected: number;
  failed: SyncFailure | null;
}

function minuteMs(iso: string): number {
  const m = parseIsoToUtcMinute(iso);
  return m ? Date.UTC(m.year, m.month - 1, m.day, m.hour, m.minute) : Number.NaN;
}

function sameCode(a: string, b: string): boolean {
  return asciiUpper(a) === asciiUpper(b);
}

export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function useBoard() {
  const online = useOnline();
  const fb = useFirebaseStatus();
  const [board, setBoard] = useState<StoredBoard>(loadBoard);
  const [family, setFamily] = useState<StoredFamily | null>(loadFamily);
  const [meta, setMeta] = useState<FamilyMeta | null>(null);
  const [remote, setRemote] = useState<Map<string, RemoteRow>>(() => new Map());
  const [syncState, setSyncState] = useState<SyncState>("off");
  const [syncError, setSyncError] = useState<SyncFailure | null>(null);
  const [lastStatus, setLastStatus] = useState(readLastStatus);
  const firstSave = useRef(true);

  // Persist every change (skip the initial render: nothing changed yet).
  useEffect(() => {
    if (firstSave.current) {
      firstSave.current = false;
      return;
    }
    saveBoard(board);
  }, [board]);

  // Other tabs (or the composer in another tab) writing the same keys.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === BOARD_KEYS.board) setBoard(loadBoard());
      else if (e.key === BOARD_KEYS.lastStatus) setLastStatus(readLastStatus());
      else if (e.key === BOARD_KEYS.family) setFamily(loadFamily());
    };
    const onFocus = () => setLastStatus(readLastStatus());
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const mergeIn = useCallback((incoming: BoardEntry[]) => {
    if (incoming.length === 0) return;
    setBoard((b) => {
      const m = mergeBoardWithHistory(b.entries, incoming, b.history);
      return { ...b, entries: m.entries, history: m.history };
    });
  }, []);

  // Live family subscription. Re-run when the family, auth or connectivity changes.
  const firestoreOn = fb.firestore !== "off" && getDb() !== null;
  useEffect(() => {
    if (!family || !firestoreOn) {
      setSyncState("off");
      setRemote(new Map());
      setMeta(null);
      return;
    }
    let cancelled = false;
    let unsub: (() => void) | null = null;
    setSyncState("connecting");
    setSyncError(null);
    void ensureSignedIn().then((user) => {
      if (cancelled) return;
      if (!user) {
        // Offline before the first sign-in: keep the local board, retry when online.
        setSyncState("error");
        setSyncError("no-auth");
        return;
      }
      unsub = subscribeFamily(family.id, {
        onMeta: (m) => {
          setMeta(m);
          if (m?.name) {
            setFamily((f) => {
              if (!f || f.id !== family.id || f.name === m.name) return f;
              const next = { ...f, name: m.name };
              saveFamily(next);
              return next;
            });
          }
        },
        onStatuses: (all, fromCache) => {
          // My own unnamed status (published as "u-<uid>") is already on the board under its local key.
          const mineId = ownUnnamedDocId(user.uid);
          const rows = all.filter((r) => r.entry.personKey !== mineId);
          setRemote(new Map(rows.map((r) => [r.entry.personKey, r])));
          setSyncState(fromCache ? "cached" : "live");
          mergeIn(rows.map((r) => r.entry));
        },
        onError: (reason) => {
          setSyncState("error");
          setSyncError(reason);
        },
      });
    });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [family?.id, firestoreOn, fb.uid, online, mergeIn]);

  const importText = useCallback(
    (text: string, origin: BoardOrigin = "sms"): ImportSummary => {
      const receivedAt = new Date().toISOString();
      // Computed from the current snapshot so the summary can be returned synchronously.
      const prev = new Map(board.entries.map((e) => [e.personKey, e.code]));
      const r = scanMessages([{ text, receivedAt, origin }], board.entries, { history: board.history });
      const changed = r.entries.filter((e) => prev.get(e.personKey) !== e.code).length;
      setBoard((b) => {
        const again = scanMessages([{ text, receivedAt, origin }], b.entries, { history: b.history });
        const seen = new Set(b.invalid.map((i) => i.snippet));
        const fresh: InvalidCode[] = again.invalid.filter((i) => !seen.has(i.snippet));
        return { entries: again.entries, history: again.history, invalid: [...b.invalid, ...fresh].slice(-50) };
      });
      return { found: r.found.length, changed, invalid: r.invalid.length };
    },
    [board],
  );

  const removeEntry = useCallback((personKey: string) => {
    setBoard((b) => {
      const history = { ...b.history };
      delete history[personKey];
      return { ...b, entries: b.entries.filter((e) => e.personKey !== personKey), history };
    });
  }, []);

  const clearBoard = useCallback(() => setBoard({ entries: [], history: {}, invalid: [] }), []);
  const clearInvalid = useCallback(() => setBoard((b) => ({ ...b, invalid: [] })), []);

  const rowSync = useCallback(
    (e: BoardEntry): RowSync => {
      if (!family) return "none";
      const r = remote.get(e.personKey);
      if (!r) return "local";
      if (sameCode(r.entry.code, e.code)) return r.pending ? "pending" : "synced";
      // Remote holds a different code: if it is not older we treat the group copy as current.
      const tr = minuteMs(r.entry.t);
      const tl = minuteMs(e.t);
      return !Number.isNaN(tr) && !Number.isNaN(tl) && tr >= tl ? "synced" : "local";
    },
    [family, remote],
  );

  const unsynced = useMemo(() => board.entries.filter((e) => rowSync(e) === "local"), [board.entries, rowSync]);

  /** Publish rows; resolves when the server answered every write (may wait for the connection). */
  const publish = useCallback(
    async (
      entries: BoardEntry[],
      onQueued?: (n: number) => void,
      opts: { mine?: boolean } = {},
    ): Promise<PublishSummary> => {
      if (!family) return { sent: 0, rejected: 0, failed: "no-firebase" };
      const settled: Array<Promise<SyncResult<null>>> = [];
      for (const e of entries) {
        const r = await publishStatus(family.id, e.code, opts);
        if (!r.ok) return { sent: 0, rejected: 0, failed: r.reason };
        settled.push(r.value.settled);
      }
      onQueued?.(settled.length);
      const results = await Promise.all(settled);
      let sent = 0;
      let rejected = 0;
      let failed: SyncFailure | null = null;
      for (const r of results) {
        if (r.ok) sent++;
        else if (r.reason === "denied") rejected++;
        else failed = r.reason;
      }
      return { sent, rejected, failed };
    },
    [family],
  );

  /** Add the composer's last status to the board as "my status". */
  const addLastStatus = useCallback((): boolean => {
    const s = readLastStatus();
    setLastStatus(s);
    if (!s) return false;
    importText(s.code, "manual");
    return true;
  }, [importText]);

  const isOnBoard = useCallback(
    (code: string) => board.entries.some((e) => sameCode(e.code, code)),
    [board.entries],
  );

  const create = useCallback(async (name: string) => {
    const r = await createFamily(name);
    if (r.ok) {
      saveFamily(r.value);
      setFamily(r.value);
    }
    return r;
  }, []);

  const join = useCallback(async (id: string) => {
    const r = await joinFamily(id);
    if (r.ok) {
      saveFamily(r.value);
      setFamily(r.value);
    }
    return r;
  }, []);

  const leave = useCallback(async () => {
    if (!family) return { ok: true, value: null } as const;
    const r = await leaveFamily(family.id, meta?.memberCount ?? null);
    // Forget the group locally even when the server call failed because the family is gone.
    if (r.ok || r.reason === "not-found" || r.reason === "denied") {
      saveFamily(null);
      setFamily(null);
    }
    return r;
  }, [family, meta]);

  const forgetFamily = useCallback(() => {
    saveFamily(null);
    setFamily(null);
  }, []);

  return {
    online,
    firestoreOn,
    board,
    family,
    meta,
    syncState,
    syncError,
    lastStatus,
    refreshLastStatus: () => setLastStatus(readLastStatus()),
    importText,
    removeEntry,
    clearBoard,
    clearInvalid,
    rowSync,
    unsynced,
    publish,
    addLastStatus,
    isOnBoard,
    create,
    join,
    leave,
    forgetFamily,
  };
}

export type BoardApi = ReturnType<typeof useBoard>;
