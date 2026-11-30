import { useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { commonMessages } from "../../i18n/common.ts";
import { useLang, useT } from "../../i18n/index.ts";
import { useOnline } from "../../hooks/useOnline.ts";
import { Button, Card, CloudUnavailable, Row, Stack } from "../../ui/index.ts";
import { copyText } from "../compose/sms.ts";
import { formatDate, type PT } from "./Cite.tsx";
import { buildGoBag, getPackSource, stepPassages, type PlanStep } from "./guide.ts";
import { buildSafeTemplate, smsToHref } from "./statusTemplate.ts";
import { nowIso, planHasContent, type PlanContact, type PrepareState } from "./store.ts";
import { adoptRemote, currentFamily, isPlanSyncPossible, pullPlan, pushPlan, type PlanSyncFailure, type RemotePlan } from "./sync.ts";

type Update = (fn: (s: PrepareState) => PrepareState) => void;

export function ShareTab({ state, update, t }: { state: PrepareState; update: Update; t: PT }) {
  return (
    <Stack>
      <PrintCard state={state} t={t} />
      <SafeMessageCard state={state} t={t} />
      <SyncCard state={state} update={update} t={t} />
    </Stack>
  );
}

// ---- printable plan --------------------------------------------------------------------------

function contactLine(c: PlanContact): string {
  return [c.name, c.phone, c.place].filter(Boolean).join(" · ");
}

function PrintCard({ state, t }: { state: PrepareState; t: PT }) {
  const { lang } = useLang();
  const [withMedical, setWithMedical] = useState(true);
  const medId = useId();
  const plan = state.plan;
  const has = planHasContent(plan);
  const dash = t("notSet");

  const missing = useMemo(() => {
    const checked = new Set(state.checked[lang]);
    return buildGoBag(lang).items.filter((i) => !checked.has(i.id));
  }, [state.checked, lang]);
  const missingCustom = state.custom.filter((c) => !c.done);

  // Sources cited anywhere on the sheet (plan step hints + missing bag items), deduplicated.
  const sources = useMemo(() => {
    const ids = new Set<string>();
    const steps: PlanStep[] = ["members", "meeting", "contacts", "medical", "review"];
    for (const s of steps) for (const p of stepPassages(s, lang)) ids.add(p.sourceId);
    for (const i of missing) ids.add(i.passage.sourceId);
    return [...ids].map((id) => getPackSource(lang, id)).filter((s) => !!s);
  }, [missing, lang]);

  const hasMedical = !!plan.medical.notes || plan.members.some((m) => m.medical);

  return (
    <Card>
      <Stack>
        <div className="no-print">
          <h2 className="prep-h2">{t("print")}</h2>
          <p>{t("printIntro")}</p>
        </div>
        {!has ? (
          <p className="muted">{t("printEmpty")}</p>
        ) : (
          <>
            {hasMedical ? (
              <label className="prep-check-label no-print" htmlFor={medId}>
                <input id={medId} type="checkbox" checked={withMedical} onChange={(e) => setWithMedical(e.target.checked)} />
                <span>{t("printIncludeMedical")}</span>
              </label>
            ) : null}
            <Row className="no-print">
              <Button variant="primary" onClick={() => window.print()}>
                {t("print")}
              </Button>
            </Row>
            <article className="prep-print" lang={lang}>
              <header>
                <h2 className="prep-print-title">{t("printTitle")}</h2>
                <p className="small">{t("printedOn", { date: formatDate(nowIso(), lang) })}</p>
              </header>

              <section>
                <h3 className="prep-h3">{t("printMembers")}</h3>
                {plan.members.length ? (
                  <table className="prep-table">
                    <thead>
                      <tr>
                        <th scope="col">{t("memberName")}</th>
                        <th scope="col">{t("memberRole")}</th>
                        <th scope="col">{t("memberPhone")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.members.map((m) => (
                        <tr key={m.id}>
                          <td>{m.name || dash}</td>
                          <td>{m.role || dash}</td>
                          <td className="prep-mono">{m.phone || dash}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p>{dash}</p>
                )}
              </section>

              <section>
                <h3 className="prep-h3">{t("printMeeting")}</h3>
                <dl className="kv">
                  <dt>{t("meetingNear")}</dt>
                  <dd>{plan.meeting.near || dash}</dd>
                  <dt>{t("meetingOutside")}</dt>
                  <dd>{plan.meeting.outside || dash}</dd>
                  <dt>{t("meetingAssembly")}</dt>
                  <dd>{plan.meeting.assembly || dash}</dd>
                  <dt>{t("bagLocation")}</dt>
                  <dd>{plan.bagLocation || dash}</dd>
                </dl>
              </section>

              <section>
                <h3 className="prep-h3">{t("printContacts")}</h3>
                <dl className="kv">
                  <dt>{t("outOfArea")}</dt>
                  <dd>{contactLine(plan.outOfArea) || dash}</dd>
                  <dt>{t("inCity")}</dt>
                  <dd>{contactLine(plan.inCity) || dash}</dd>
                  <dt>112</dt>
                  <dd>{t("printFooter")}</dd>
                </dl>
              </section>

              {withMedical && hasMedical ? (
                <section>
                  <h3 className="prep-h3">{t("printMedical")}</h3>
                  {plan.medical.notes ? <p className="prep-pre">{plan.medical.notes}</p> : null}
                  <dl className="kv">
                    {plan.members
                      .filter((m) => m.medical)
                      .map((m, i) => (
                        <div key={m.id} className="prep-kv-row">
                          <dt>{m.name || t("memberLabel", { n: i + 1 })}</dt>
                          <dd className="prep-pre">{m.medical}</dd>
                        </div>
                      ))}
                  </dl>
                </section>
              ) : null}

              <section>
                <h3 className="prep-h3">{t("printBag")}</h3>
                {missing.length + missingCustom.length === 0 ? (
                  <p>{t("printBagDone")}</p>
                ) : (
                  <ul className="prep-print-list">
                    {missing.map((i) => (
                      <li key={i.id}>
                        ☐ {i.label} <span className="small muted">[{i.passage.id}]</span>
                      </li>
                    ))}
                    {missingCustom.map((c) => (
                      <li key={c.id}>☐ {c.label}</li>
                    ))}
                  </ul>
                )}
              </section>

              {sources.length ? (
                <section>
                  <h3 className="prep-h3">{t("printSources")}</h3>
                  <ul className="prep-print-list small">
                    {sources.map((s) => (
                      <li key={s.id}>
                        {s.publisher} — {s.title} ({s.date}) — {s.url}
                      </li>
                    ))}
                  </ul>
                  <p className="small">{t("publicDoc")}</p>
                </section>
              ) : null}

              <footer className="prep-print-footer">
                <strong>{t("printFooter")}</strong>
              </footer>
            </article>
          </>
        )}
      </Stack>
    </Card>
  );
}

// ---- pre-filled "I'm safe" SMS ---------------------------------------------------------------

function SafeMessageCard({ state, t }: { state: PrepareState; t: PT }) {
  const { lang } = useLang();
  const plan = state.plan;
  const nameOptions = plan.members.map((m) => m.name.trim()).filter(Boolean);
  const [name, setName] = useState(nameOptions[0] ?? "");
  const [people, setPeople] = useState<number | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "ok" | "fail">("idle");
  const nameId = useId();
  const peopleId = useId();
  const listId = useId();

  const phone = plan.outOfArea.phone.replace(/[^0-9+]/g, "");
  // Preview uses "now"; the real body is rebuilt at tap time so the code's time is current.
  const preview = buildSafeTemplate({ name, people, lang });

  const openSms = () => {
    const tpl = buildSafeTemplate({ name, people, lang });
    if (!tpl.ok || !phone) return;
    window.location.href = smsToHref(phone, tpl.body);
  };

  const copy = async () => {
    const tpl = buildSafeTemplate({ name, people, lang });
    if (!tpl.ok) return;
    setCopyState((await copyText(tpl.body)) ? "ok" : "fail");
    setTimeout(() => setCopyState("idle"), 2500);
  };

  return (
    <Card>
      <Stack>
        <div>
          <h2 className="prep-h2">{t("safeTitle")}</h2>
          <p>{t("safeIntro")}</p>
        </div>
        <div className="prep-grid">
          <div className="field">
            <label htmlFor={nameId}>{t("safeName")}</label>
            <input
              id={nameId}
              className="input"
              list={nameOptions.length ? listId : undefined}
              value={name}
              maxLength={40}
              onChange={(e) => setName(e.target.value)}
            />
            {nameOptions.length ? (
              <datalist id={listId}>
                {nameOptions.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor={peopleId}>{t("safePeople")}</label>
            <select
              id={peopleId}
              className="select"
              value={people == null ? "" : String(people)}
              onChange={(e) => setPeople(e.target.value === "" ? null : Number(e.target.value))}
            >
              <option value="">{t("safePeopleNone")}</option>
              {Array.from({ length: 10 }, (_, i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </div>
        </div>
        {preview.ok ? (
          <div>
            <p className="label">{t("safePreview")}</p>
            <pre className="prep-sms" aria-live="polite">
              {preview.body}
            </pre>
          </div>
        ) : null}
        {phone ? (
          <p className="small">{t("safeTo", { name: [plan.outOfArea.name, plan.outOfArea.phone].filter(Boolean).join(" · ") })}</p>
        ) : (
          <p className="small prep-warn">{t("safeNoContact")}</p>
        )}
        <Row>
          <Button variant="primary" onClick={openSms} disabled={!phone || !preview.ok}>
            {t("safeOpen")}
          </Button>
          <Button onClick={() => void copy()} disabled={!preview.ok}>
            {copyState === "ok" ? t("copied") : t("safeCopy")}
          </Button>
          {copyState === "fail" ? <span className="small prep-warn">{t("copyFailed")}</span> : null}
        </Row>
        <p className="small muted">{t("safeNote")}</p>
      </Stack>
    </Card>
  );
}

// ---- optional family sync --------------------------------------------------------------------

type SyncUi =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "pushed" }
  | { kind: "remote"; remote: RemotePlan }
  | { kind: "adopted" }
  | { kind: "error"; reason: PlanSyncFailure };

function SyncCard({ state, update, t }: { state: PrepareState; update: Update; t: PT }) {
  const { lang } = useLang();
  const c = useT(commonMessages);
  const online = useOnline();
  const [ui, setUi] = useState<SyncUi>({ kind: "idle" });
  const medId = useId();
  const family = currentFamily();
  const possible = isPlanSyncPossible();
  const busy = ui.kind === "working";
  const canAct = possible && online && !!family && !busy;

  const push = async () => {
    setUi({ kind: "working" });
    const r = await pushPlan(state.plan, state.sync.includeMedical);
    if (r.ok) {
      update((s) => ({ ...s, sync: { ...s.sync, lastPushedAt: r.value.at } }));
      setUi({ kind: "pushed" });
    } else setUi({ kind: "error", reason: r.reason });
  };

  const pull = async () => {
    setUi({ kind: "working" });
    const r = await pullPlan();
    if (r.ok) {
      update((s) => ({ ...s, sync: { ...s.sync, lastPulledAt: nowIso() } }));
      setUi({ kind: "remote", remote: r.value.remote });
    } else setUi({ kind: "error", reason: r.reason });
  };

  const adopt = (remote: RemotePlan) => {
    update((s) => ({ ...s, plan: adoptRemote(s.plan, remote) }));
    setUi({ kind: "adopted" });
  };

  return (
    <Card>
      <Stack>
        <div>
          <h2 className="prep-h2">{t("syncTitle")}</h2>
          <p>{t("syncIntro")}</p>
        </div>
        {!possible ? <CloudUnavailable>{t("err_no-firebase")}</CloudUnavailable> : null}
        {family ? (
          <p className="small">
            <strong>{t("syncFamily", { name: family.name || family.id.slice(0, 6) })}</strong>
          </p>
        ) : (
          <Row>
            <span className="small muted">{t("syncNoFamily")}</span>
            <Link to="/board" className="btn">
              {t("syncGoBoard")}
            </Link>
          </Row>
        )}
        {!online ? <p className="small prep-warn">{t("err_offline")}</p> : null}
        <label className="prep-check-label" htmlFor={medId}>
          <input
            id={medId}
            type="checkbox"
            checked={state.sync.includeMedical}
            onChange={(e) => {
              const v = e.target.checked;
              update((s) => ({ ...s, sync: { ...s.sync, includeMedical: v } }));
            }}
          />
          <span>{t("syncIncludeMedical")}</span>
        </label>
        <Row>
          <Button variant="primary" disabled={!canAct || !planHasContent(state.plan)} onClick={() => void push()}>
            {t("syncPush")}
          </Button>
          <Button disabled={!canAct} onClick={() => void pull()}>
            {t("syncPull")}
          </Button>
        </Row>
        <div aria-live="polite">
          {ui.kind === "working" ? <p className="small muted">{t("syncWorking")}</p> : null}
          {ui.kind === "pushed" ? <p className="small prep-ok">{t("syncPushed")}</p> : null}
          {ui.kind === "adopted" ? <p className="small prep-ok">{t("syncAdopted")}</p> : null}
          {ui.kind === "error" ? (
            <p className="small prep-warn">{ui.reason === "no-firebase" ? c("cloudUnavailable") : t(`err_${ui.reason}`)}</p>
          ) : null}
          {ui.kind === "remote" ? (
            <RemoteChoice remote={ui.remote} local={state.plan.updatedAt} t={t} lang={lang} onAdopt={adopt} onKeep={() => setUi({ kind: "idle" })} />
          ) : null}
        </div>
        {state.sync.lastPushedAt || state.sync.lastPulledAt ? (
          <p className="small muted">
            {state.sync.lastPushedAt ? t("syncLastPushed", { date: formatDate(state.sync.lastPushedAt, lang) }) : null}
            {state.sync.lastPushedAt && state.sync.lastPulledAt ? " · " : null}
            {state.sync.lastPulledAt ? t("syncLastPulled", { date: formatDate(state.sync.lastPulledAt, lang) }) : null}
          </p>
        ) : null}
      </Stack>
    </Card>
  );
}

function RemoteChoice({
  remote,
  local,
  t,
  lang,
  onAdopt,
  onKeep,
}: {
  remote: RemotePlan;
  local: string | null;
  t: PT;
  lang: "tr" | "en";
  onAdopt: (r: RemotePlan) => void;
  onKeep: () => void;
}) {
  const remoteMs = remote.t ? Date.parse(remote.t) : 0;
  const localMs = local ? Date.parse(local) : 0;
  const relation = remote.mine && remoteMs >= localMs ? "syncRemoteMine" : remoteMs > localMs ? "syncRemoteNewer" : "syncRemoteOlder";
  const p = remote.plan;
  return (
    <div className="prep-remote stack">
      <p className="small">
        {t("syncRemote", { date: formatDate(remote.t, lang) || t("notSet") })} {t(relation)}
      </p>
      <ul className="small prep-print-list">
        <li>
          {t("printMembers")}: {p.members.map((m) => m.name).filter(Boolean).join(", ") || t("notSet")}
        </li>
        <li>
          {t("meetingNear")}: {p.meeting.near || t("notSet")}
        </li>
        <li>
          {t("outOfArea")}: {contactLine(p.outOfArea) || t("notSet")}
        </li>
      </ul>
      <Row>
        <Button variant={relation === "syncRemoteNewer" ? "primary" : "default"} onClick={() => onAdopt(remote)}>
          {t("syncAdopt")}
        </Button>
        <Button onClick={onKeep}>{t("syncKeep")}</Button>
      </Row>
    </div>
  );
}

