import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { boardDisplayName, entryFromFields, renderBoard, renderBoardLine, type BoardEntry, type BoardOrigin } from "@iris/core";
import { boardMessages } from "../../i18n/board.ts";
import { useLang, useT } from "../../i18n/index.ts";
import { Button, Card, PageHeader, Pill, Row, Stack } from "../../ui/index.ts";
import { BoardList, InvalidList, type BoardT } from "./BoardList.tsx";
import { FamilyCard, NoteLine, publishNote, type Note } from "./FamilyCard.tsx";
import { useBoard, useNow, type BoardApi } from "./useBoard.ts";
import { QrScanner } from "./QrScanner.tsx";
import "./board.css";

const MAX_FILE_BYTES = 2 * 1024 * 1024;

function ImportCard({ api, t }: { api: BoardApi; t: BoardT }) {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState("");
  const [note, setNote] = useState<Note | null>(null);
  /** Where the text in the box came from: "qr" after a scan until the user edits it. */
  const [origin, setOrigin] = useState<BoardOrigin>("sms");
  const fileRef = useRef<HTMLInputElement>(null);

  // /board?code=... (QR links) or ?text= / ?title= / ?url= (share links, the PWA share target): prefill only,
  // the user confirms by adding.
  useEffect(() => {
    const code = params.get("code");
    const shared = ["title", "text", "url"]
      .map((k) => params.get(k)?.trim() ?? "")
      .filter((v, i, all) => v !== "" && all.indexOf(v) === i)
      .join("\n");
    const incoming = code ?? shared;
    if (!incoming) return;
    setText(incoming.slice(0, 5000));
    if (code) setOrigin("qr");
    setNote({ tone: "neutral", text: t("importFromLink") });
    const next = new URLSearchParams(params);
    for (const k of ["code", "text", "title", "url"]) next.delete(k);
    setParams(next, { replace: true });
  }, []);

  const add = (value: string, from: BoardOrigin = "sms") => {
    if (value.trim() === "") return;
    const s = api.importText(value, from);
    if (s.found === 0 && s.invalid === 0) {
      setNote({ tone: "bad", text: t("importNone") });
      return;
    }
    const parts = [t("importResult", { found: s.found, changed: s.changed })];
    if (s.invalid > 0) parts.push(t("importResultInvalid", { n: s.invalid }));
    setNote({ tone: s.found > 0 ? "ok" : "bad", text: parts.join(" ") });
    if (s.found > 0) {
      setText("");
      setOrigin("sms");
    }
  };

  const onScanned = (scanned: string) => {
    setText(scanned.slice(0, 5000));
    setOrigin("qr");
    setNote({ tone: "neutral", text: t("importFromQr") });
  };

  const onFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setNote({ tone: "bad", text: t("importFileTooBig") });
      return;
    }
    try {
      add(await file.text());
    } catch {
      setNote({ tone: "bad", text: t("importFileError") });
    }
  };

  return (
    <Card aria-labelledby="board-import">
      <h2 id="board-import">{t("importTitle")}</h2>
      <Stack>
        <div className="field">
          <label htmlFor="board-import-text">{t("importLabel")}</label>
          <textarea
            id="board-import-text"
            className="textarea"
            value={text}
            placeholder={t("importPlaceholder")}
            onChange={(e) => {
              setText(e.target.value);
              setOrigin("sms");
            }}
            spellCheck={false}
            autoCapitalize="off"
          />
          <span className="small muted">{t("importHint")}</span>
        </div>
        <Row>
          <Button variant="primary" onClick={() => add(text, origin)} disabled={text.trim() === ""}>
            {t("importAdd")}
          </Button>
          <Button onClick={() => fileRef.current?.click()}>{t("importFile")}</Button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            onChange={(e) => void onFile(e)}
            hidden
          />
        </Row>
        <QrScanner t={t} onResult={onScanned} />
        <NoteLine note={note} />
      </Stack>
    </Card>
  );
}

function MyStatusCard({ api, t }: { api: BoardApi; t: BoardT }) {
  const { lang } = useLang();
  const [note, setNote] = useState<Note | null>(null);
  const s = api.lastStatus;

  useEffect(() => {
    api.refreshLastStatus();
  }, []);

  if (!s) {
    return (
      <Card aria-labelledby="board-mine">
        <h2 id="board-mine">{t("mineTitle")}</h2>
        <Row>
          <p className="muted board-note">{t("mineNone")}</p>
          <Link className="btn" to="/compose">
            {t("mineCompose")}
          </Link>
        </Row>
      </Card>
    );
  }

  const preview: BoardEntry = entryFromFields(s.fields, s.code, "manual");
  const onBoard = api.isOnBoard(s.code);

  const onPublish = () => {
    if (!onBoard) api.addLastStatus();
    setNote(null);
    void api
      .publish(
        [preview],
        (n) => {
          if (!navigator.onLine) setNote({ tone: "neutral", text: t("familyQueued", { n }) });
        },
        { mine: true },
      )
      .then((r) => setNote(publishNote(t, r)));
  };

  return (
    <Card aria-labelledby="board-mine">
      <h2 id="board-mine">{t("mineTitle")}</h2>
      <Stack>
        <p className="board-note">{renderBoardLine(preview, lang)}</p>
        <p className="board-code">{s.code}</p>
        <p className="small muted board-note">{t("mineHint")}</p>
        <Row>
          {onBoard ? (
            <Pill tone="ok">{t("mineOnBoard")}</Pill>
          ) : (
            <Button onClick={() => api.addLastStatus()}>{t("mineAdd")}</Button>
          )}
          {api.family && api.firestoreOn ? (
            <Button variant="primary" onClick={onPublish}>
              {t("minePublish")}
            </Button>
          ) : null}
        </Row>
        <NoteLine note={note} />
      </Stack>
    </Card>
  );
}

export default function BoardPage() {
  const t = useT(boardMessages);
  const { lang } = useLang();
  const api = useBoard();
  const now = useNow();
  const [boardNote, setBoardNote] = useState<Note | null>(null);
  const { entries, history, invalid } = api.board;
  const canPublish = Boolean(api.family && api.firestoreOn);

  const onCopy = async () => {
    const text = renderBoard(entries, lang, { time: "utc" }).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setBoardNote({ tone: "ok", text: t("copied") });
    } catch {
      setBoardNote({ tone: "bad", text: t("copyFailed") });
    }
  };

  const onRemove = (e: BoardEntry) => {
    if (window.confirm(t("removeConfirm", { name: boardDisplayName(e, lang) }))) api.removeEntry(e.personKey);
  };

  const onPublishOne = (e: BoardEntry) => {
    setBoardNote(null);
    void api
      .publish([e], (n) => {
        if (!navigator.onLine) setBoardNote({ tone: "neutral", text: t("familyQueued", { n }) });
      })
      .then((r) => setBoardNote(publishNote(t, r)));
  };

  return (
    <>
      <PageHeader title={t("title")}>
        {entries.length > 0 ? <Pill tone="neutral">{t("boardCount", { n: entries.length })}</Pill> : null}
      </PageHeader>
      <p className="muted">{t("intro")}</p>

      <ImportCard api={api} t={t} />

      <Card aria-labelledby="board-people">
        <h2 id="board-people">{t("boardTitle")}</h2>
        <Stack>
          <BoardList
            entries={entries}
            history={history}
            lang={lang}
            now={now}
            t={t}
            online={api.online}
            canPublish={canPublish}
            rowSync={api.rowSync}
            onPublish={onPublishOne}
            onRemove={onRemove}
          />
          {entries.length > 0 ? (
            <Row>
              <Button onClick={() => void onCopy()}>{t("copyBoard")}</Button>
              <Button
                variant="ghost"
                onClick={() => {
                  if (window.confirm(t("clearConfirm"))) api.clearBoard();
                }}
              >
                {t("clearBoard")}
              </Button>
            </Row>
          ) : null}
          <NoteLine note={boardNote} />
        </Stack>
      </Card>

      <InvalidList items={invalid} lang={lang} t={t} onClear={api.clearInvalid} />

      <MyStatusCard api={api} t={t} />

      <FamilyCard api={api} t={t} />
    </>
  );
}
