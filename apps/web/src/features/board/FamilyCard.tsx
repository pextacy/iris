import { useState, type FormEvent } from "react";
import { Button, Card, CloudUnavailable, Pill, Row, Stack } from "../../ui/index.ts";
import type { BoardT } from "./BoardList.tsx";
import { extractFamilyId } from "./store.ts";
import type { SyncFailure } from "./sync.ts";
import type { BoardApi, PublishSummary } from "./useBoard.ts";

export function failureText(t: BoardT, reason: SyncFailure | null | undefined): string {
  switch (reason) {
    case "no-firebase":
      return t("errNoFirebase");
    case "no-auth":
      return t("errNoAuth");
    case "not-found":
      return t("errNotFound");
    case "denied":
      return t("errDenied");
    case "invalid":
      return t("errInvalid");
    case "network":
      return t("errNetwork");
    default:
      return t("errUnknown");
  }
}

export interface Note {
  tone: "ok" | "bad" | "neutral";
  text: string;
}

export function publishNote(t: BoardT, s: PublishSummary): Note {
  if (s.failed && s.sent === 0 && s.rejected === 0) return { tone: "bad", text: failureText(t, s.failed) };
  const parts: string[] = [];
  if (s.sent > 0) parts.push(t("familyPublished", { n: s.sent }));
  if (s.rejected > 0) parts.push(t("familyKeptNewer", { n: s.rejected }));
  if (s.failed) parts.push(failureText(t, s.failed));
  return { tone: s.rejected > 0 || s.failed ? "neutral" : "ok", text: parts.join(" ") || t("familyPublishNone") };
}

export function NoteLine({ note }: { note: Note | null }) {
  if (!note) return null;
  return (
    <p className="board-note small" data-tone={note.tone} role="status" aria-live="polite">
      {note.text}
    </p>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function FamilyCard({ api, t }: { api: BoardApi; t: BoardT }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const { family, meta, syncState, syncError, online } = api;

  if (!api.firestoreOn) {
    return (
      <Card aria-labelledby="board-family">
        <h2 id="board-family">{t("familyTitle")}</h2>
        <CloudUnavailable>{t("familyUnavailable")}</CloudUnavailable>
      </Card>
    );
  }

  const run = async (fn: () => Promise<Note | null>) => {
    setBusy(true);
    setNote(null);
    try {
      setNote(await fn());
    } finally {
      setBusy(false);
    }
  };

  const onCreate = (ev: FormEvent) => {
    ev.preventDefault();
    void run(async () => {
      const r = await api.create(name);
      return r.ok ? null : { tone: "bad", text: failureText(t, r.reason) };
    });
  };

  const onJoin = (ev: FormEvent) => {
    ev.preventDefault();
    const id = extractFamilyId(code);
    if (!id) {
      setNote({ tone: "bad", text: t("familyBadCode") });
      return;
    }
    void run(async () => {
      const r = await api.join(id);
      if (r.ok) setCode("");
      return r.ok ? null : { tone: "bad", text: failureText(t, r.reason) };
    });
  };

  if (!family) {
    return (
      <Card aria-labelledby="board-family">
        <h2 id="board-family">{t("familyTitle")}</h2>
        <Stack>
          <p className="muted small board-note">{t("familyIntro")}</p>
          {!online ? <p className="small board-note">{t("familyNeedsOnline")}</p> : null}
          <div className="board-twocol">
            <form className="stack" onSubmit={onCreate}>
              <h3 style={{ margin: 0 }}>{t("familyCreateTitle")}</h3>
              <div className="field">
                <label htmlFor="board-family-name">{t("familyNameLabel")}</label>
                <input
                  id="board-family-name"
                  className="input"
                  maxLength={60}
                  value={name}
                  placeholder={t("familyNamePlaceholder")}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <Button type="submit" variant="primary" disabled={busy || !online}>
                {busy ? t("familyWorking") : t("familyCreate")}
              </Button>
            </form>
            <form className="stack" onSubmit={onJoin}>
              <h3 style={{ margin: 0 }}>{t("familyJoinTitle")}</h3>
              <div className="field">
                <label htmlFor="board-family-code">{t("familyCodeLabel")}</label>
                <input
                  id="board-family-code"
                  className="input"
                  value={code}
                  placeholder={t("familyCodePlaceholder")}
                  onChange={(e) => setCode(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
              </div>
              <Button type="submit" disabled={busy || !online || code.trim() === ""}>
                {busy ? t("familyWorking") : t("familyJoin")}
              </Button>
            </form>
          </div>
          <NoteLine note={note} />
        </Stack>
      </Card>
    );
  }

  const gone = syncState === "error" && (syncError === "denied" || syncError === "not-found");
  const stateLabel =
    syncState === "live" ? t("familyLive") : syncState === "cached" ? t("familyCached") : syncState === "error" ? failureText(t, syncError) : t("familyConnecting");
  const stateTone = syncState === "live" ? "ok" : syncState === "error" ? "bad" : "warn";
  const shareText = t("familyShareText", { code: family.id });
  const pending = api.unsynced.length;

  const onShare = () =>
    void run(async () => {
      if (typeof navigator.share === "function") {
        try {
          await navigator.share({ text: shareText });
          return null;
        } catch {
          /* cancelled or unsupported: fall back to copying */
        }
      }
      return (await copyText(shareText)) ? { tone: "ok", text: t("copied") } : { tone: "bad", text: t("copyFailed") };
    });

  // Not wrapped in run(): offline, Firestore settles the writes only after reconnecting, and the card
  // must stay usable meanwhile. setDoc is idempotent, so a double tap is harmless.
  const onPublishAll = () => {
    if (pending === 0) {
      setNote({ tone: "neutral", text: t("familyPublishNone") });
      return;
    }
    setNote(null);
    void api
      .publish(api.unsynced, (n) => {
        if (!navigator.onLine) setNote({ tone: "neutral", text: t("familyQueued", { n }) });
      })
      .then((s) => setNote(publishNote(t, s)));
  };

  const onLeave = () => {
    if (!window.confirm(t("familyLeaveConfirm"))) return;
    void run(async () => {
      const r = await api.leave();
      return r.ok ? null : { tone: "bad", text: failureText(t, r.reason) };
    });
  };

  return (
    <Card aria-labelledby="board-family">
      <h2 id="board-family">{family.name || meta?.name || t("familyTitle")}</h2>
      <Stack>
        <Row>
          <Pill tone={stateTone}>{stateLabel}</Pill>
          {meta ? <span className="small muted">{t("familyMembers", { n: meta.memberCount })}</span> : null}
        </Row>
        {gone ? (
          <Row>
            <p className="board-note small" data-tone="bad">
              {t("familyGone")}
            </p>
            <Button variant="ghost" onClick={api.forgetFamily}>
              {t("familyLeave")}
            </Button>
          </Row>
        ) : null}
        <div className="field">
          <span className="label">{t("familyCode")}</span>
          <span className="board-familycode">{family.id}</span>
          <span className="small muted">{t("familyIntro")}</span>
        </div>
        <Row>
          <Button
            onClick={() =>
              void run(async () =>
                (await copyText(family.id)) ? { tone: "ok", text: t("copied") } : { tone: "bad", text: t("copyFailed") },
              )
            }
          >
            {t("familyCopyCode")}
          </Button>
          <Button onClick={onShare}>{t("familyShare")}</Button>
        </Row>
        <Row>
          <Button variant="primary" onClick={onPublishAll} disabled={busy || pending === 0}>
            {pending === 0 ? t("familyPublishNone") : t("familyPublishAll", { n: pending })}
          </Button>
          <Button variant="ghost" onClick={onLeave} disabled={busy}>
            {t("familyLeave")}
          </Button>
        </Row>
        <NoteLine note={note} />
      </Stack>
    </Card>
  );
}
