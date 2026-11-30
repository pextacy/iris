import { useState } from "react";
import {
  BOARD_BUILDING_LABELS,
  BOARD_NEED_LABELS,
  BOARD_STATE_LABELS,
  boardDisplayName,
  decodeGeohash,
  describeInvalid,
  formatBoardTime,
  type BoardEntry,
  type BoardHistory,
  type InvalidCode,
  type Lang,
} from "@iris/core";
import { boardMessages } from "../../i18n/board.ts";
import type { TFn } from "../../i18n/index.ts";
import { Button, Card, Pill, Row, type PillTone } from "../../ui/index.ts";
import type { RowSync } from "./useBoard.ts";

export type BoardT = TFn<keyof (typeof boardMessages)["en"]>;

interface Place {
  lat: number;
  lon: number;
  radiusM: number;
  url: string;
}

function placeOf(geohash: string | undefined): Place | null {
  if (!geohash) return null;
  try {
    const b = decodeGeohash(geohash);
    const lat = Number(b.lat.toFixed(5));
    const lon = Number(b.lon.toFixed(5));
    const radiusM = Math.round(Math.max(b.latErr, b.lonErr * Math.cos((b.lat * Math.PI) / 180)) * 111_320);
    const url = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
    return { lat, lon, radiusM, url };
  } catch {
    return null;
  }
}

const SYNC_TONE: Record<Exclude<RowSync, "none">, PillTone> = { synced: "ok", pending: "warn", local: "neutral" };

function originLabel(t: BoardT, e: BoardEntry): string {
  switch (e.origin) {
    case "firestore":
      return t("originFirestore");
    case "qr":
      return t("originQr");
    case "manual":
      return t("originManual");
    default:
      return t("originSms");
  }
}

function PersonCard(props: {
  entry: BoardEntry;
  lang: Lang;
  now: Date;
  t: BoardT;
  updates: number;
  sync: RowSync;
  online: boolean;
  canPublish: boolean;
  onPublish: (e: BoardEntry) => void;
  onRemove: (e: BoardEntry) => void;
}) {
  const { entry: e, lang, now, t, sync } = props;
  const [showCode, setShowCode] = useState(false);
  const name = boardDisplayName(e, lang);
  const place = placeOf(e.geohash);
  const rel = formatBoardTime(e.t, lang, "relative", now);
  const utc = formatBoardTime(e.t, lang, "utc", now);
  const headingId = `board-p-${e.personKey}`;
  const syncLabel =
    sync === "synced" ? t("syncSynced") : sync === "pending" ? t("syncPending") : sync === "local" ? t("syncLocal") : "";

  return (
    <li className="board-person" data-state={e.state} aria-labelledby={headingId}>
      <div className="board-person-head">
        <h3 className="board-person-name" id={headingId}>
          {name}
        </h3>
        <span className="board-state">{BOARD_STATE_LABELS[lang][e.state]}</span>
        <time className="board-person-time" dateTime={e.t} title={t("statusTimeUtc", { t: utc })}>
          {rel || utc}
        </time>
      </div>

      <dl className="board-facts">
        <dt>{t("colPeople")}</dt>
        <dd>{e.people == null ? t("unknown") : e.people === 0 ? t("alone") : e.people}</dd>
        <dt>{t("colInjured")}</dt>
        <dd>{e.injured == null ? t("unknown") : e.injured}</dd>
        <dt>{t("colBuilding")}</dt>
        <dd>{e.building == null ? t("unknown") : BOARD_BUILDING_LABELS[lang][e.building]}</dd>
        <dt>{t("colNeeds")}</dt>
        <dd>
          {e.needs.length === 0 ? (
            t("noNeeds")
          ) : (
            <span className="board-needs">
              {e.needs.map((n) => (
                <span key={n} className="board-need" data-need={n}>
                  {BOARD_NEED_LABELS[lang][n]}
                </span>
              ))}
            </span>
          )}
        </dd>
        <dt>{t("colPlace")}</dt>
        <dd>
          {place ? (
            <>
              <a href={place.url} target="_blank" rel="noopener noreferrer">
                {t("openMap")}
              </a>{" "}
              <span className="small muted">
                {place.lat}, {place.lon} (±{place.radiusM} m)
                {props.online ? "" : ` · ${t("mapOffline")}`}
              </span>
            </>
          ) : (
            <span className="muted">{t("noPlace")}</span>
          )}
        </dd>
      </dl>

      {showCode ? <p className="board-code">{e.code}</p> : null}

      <div className="board-person-foot">
        <Pill tone="neutral">{originLabel(t, e)}</Pill>
        {sync !== "none" ? <Pill tone={SYNC_TONE[sync]}>{syncLabel}</Pill> : null}
        {props.updates > 1 ? <span className="small muted">{t("updates", { n: props.updates })}</span> : null}
        <div className="board-person-actions">
          <Button variant="ghost" onClick={() => setShowCode((v) => !v)} aria-pressed={showCode}>
            {t("showCode")}
          </Button>
          {props.canPublish && sync === "local" ? (
            <Button onClick={() => props.onPublish(e)}>{t("publishOne")}</Button>
          ) : null}
          <Button variant="ghost" onClick={() => props.onRemove(e)}>
            {t("remove")}
          </Button>
        </div>
      </div>
    </li>
  );
}

export function BoardList(props: {
  entries: BoardEntry[];
  history: BoardHistory;
  lang: Lang;
  now: Date;
  t: BoardT;
  online: boolean;
  canPublish: boolean;
  rowSync: (e: BoardEntry) => RowSync;
  onPublish: (e: BoardEntry) => void;
  onRemove: (e: BoardEntry) => void;
}) {
  const { entries, t } = props;
  if (entries.length === 0) return <p className="muted">{t("boardEmpty")}</p>;
  return (
    <ul className="board-people" aria-label={t("boardTitle")}>
      {entries.map((e) => (
        <PersonCard
          key={e.personKey}
          entry={e}
          lang={props.lang}
          now={props.now}
          t={t}
          updates={props.history[e.personKey]?.count ?? 1}
          sync={props.rowSync(e)}
          online={props.online}
          canPublish={props.canPublish}
          onPublish={props.onPublish}
          onRemove={props.onRemove}
        />
      ))}
    </ul>
  );
}

export function InvalidList(props: { items: InvalidCode[]; lang: Lang; t: BoardT; onClear: () => void }) {
  const { items, lang, t } = props;
  if (items.length === 0) return null;
  return (
    <Card aria-labelledby="board-invalid">
      <h2 id="board-invalid">{t("invalidTitle")}</h2>
      <p className="muted small">{t("invalidIntro")}</p>
      <ul className="board-invalid">
        {items.map((i, idx) => (
          <li key={`${i.snippet}-${idx}`}>
            <strong>{describeInvalid(i, lang)}</strong>
            <code className="board-code">{i.snippet}</code>
          </li>
        ))}
      </ul>
      <Row style={{ marginTop: 12 }}>
        <Button variant="ghost" onClick={props.onClear}>
          {t("invalidClear")}
        </Button>
      </Row>
    </Card>
  );
}
