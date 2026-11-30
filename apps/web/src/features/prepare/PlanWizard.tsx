import { useId, useRef, useState, type ReactNode } from "react";
import { useLang } from "../../i18n/index.ts";
import { Button, Card, Row, Stack } from "../../ui/index.ts";
import { GuideHints, formatDate, type PT } from "./Cite.tsx";
import { stepPassages, type PlanStep } from "./guide.ts";
import {
  cleanPhone,
  editPlan,
  LIMITS,
  newId,
  nowIso,
  planHasContent,
  reviewDue,
  type HouseholdPlan,
  type PlanContact,
  type PrepareState,
} from "./store.ts";

const STEPS: readonly PlanStep[] = ["members", "meeting", "contacts", "medical", "review"];

const STEP_TITLE: Record<PlanStep, "stepMembers" | "stepMeeting" | "stepContacts" | "stepMedical" | "stepReview"> = {
  members: "stepMembers",
  meeting: "stepMeeting",
  contacts: "stepContacts",
  medical: "stepMedical",
  review: "stepReview",
};

type Update = (fn: (s: PrepareState) => PrepareState) => void;

function Field({
  label,
  value,
  onChange,
  placeholder,
  max,
  type = "text",
  multiline,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  max: number;
  type?: "text" | "tel";
  multiline?: boolean;
  autoComplete?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea
          id={id}
          className="textarea"
          value={value}
          maxLength={max}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className="input"
          type={type}
          inputMode={type === "tel" ? "tel" : undefined}
          autoComplete={autoComplete ?? "off"}
          value={value}
          maxLength={max}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

export function PlanWizard({ state, update, t }: { state: PrepareState; update: Update; t: PT }) {
  const { lang } = useLang();
  const [stepIdx, setStepIdx] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const step = STEPS[stepIdx] ?? "members";
  const plan = state.plan;

  const setPlan = (fn: (p: HouseholdPlan) => HouseholdPlan) => update((s) => editPlan(s, fn));

  const go = (i: number) => {
    setStepIdx(Math.max(0, Math.min(STEPS.length - 1, i)));
    // Move focus to the step heading for keyboard and screen-reader users.
    requestAnimationFrame(() => headingRef.current?.focus());
  };

  let body: ReactNode;
  if (step === "members") body = <MembersStep plan={plan} setPlan={setPlan} t={t} />;
  else if (step === "meeting") body = <MeetingStep plan={plan} setPlan={setPlan} t={t} />;
  else if (step === "contacts") body = <ContactsStep plan={plan} setPlan={setPlan} t={t} />;
  else if (step === "medical") body = <MedicalStep plan={plan} setPlan={setPlan} t={t} />;
  else
    body = (
      <ReviewStep
        plan={plan}
        t={t}
        lang={lang}
        onReviewed={() => update((s) => ({ ...s, plan: { ...s.plan, reviewedAt: nowIso() } }))}
        onEdit={(i) => go(i)}
      />
    );

  return (
    <Stack>
      <nav aria-label={t("stepsLabel")}>
        <ol className="prep-steps">
          {STEPS.map((s, i) => (
            <li key={s}>
              <button
                type="button"
                className="prep-step"
                aria-current={i === stepIdx ? "step" : undefined}
                onClick={() => go(i)}
              >
                <span className="prep-step-n" aria-hidden="true">
                  {i + 1}
                </span>
                <span>{t(STEP_TITLE[s])}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <Card>
        <Stack>
          <div>
            <p className="small muted prep-stepof">{t("stepOf", { n: stepIdx + 1, total: STEPS.length })}</p>
            <h2 ref={headingRef} tabIndex={-1} className="prep-h2">
              {t(STEP_TITLE[step])}
            </h2>
          </div>
          {body}
          <GuideHints passages={stepPassages(step, lang)} t={t} />
          <Row className="prep-nav">
            <Button onClick={() => go(stepIdx - 1)} disabled={stepIdx === 0}>
              {t("back")}
            </Button>
            {stepIdx < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => go(stepIdx + 1)}>
                {t("next")}
              </Button>
            ) : null}
          </Row>
          {plan.updatedAt ? <p className="small muted">{t("savedAt", { date: formatDate(plan.updatedAt, lang) })}</p> : null}
        </Stack>
      </Card>
    </Stack>
  );
}

type StepProps = { plan: HouseholdPlan; setPlan: (fn: (p: HouseholdPlan) => HouseholdPlan) => void; t: PT };

function MembersStep({ plan, setPlan, t }: StepProps) {
  const full = plan.members.length >= LIMITS.members;
  const patch = (id: string, change: Partial<HouseholdPlan["members"][number]>) =>
    setPlan((p) => ({ ...p, members: p.members.map((m) => (m.id === id ? { ...m, ...change } : m)) }));
  return (
    <Stack>
      <p>{t("membersIntro")}</p>
      {plan.members.length === 0 ? <p className="muted">{t("noMembers")}</p> : null}
      <ul className="prep-members">
        {plan.members.map((m, i) => (
          <li key={m.id} className="prep-member">
            <fieldset>
              <legend>{m.name || t("memberLabel", { n: i + 1 })}</legend>
              <div className="prep-grid">
                <Field label={t("memberName")} value={m.name} max={LIMITS.name} onChange={(v) => patch(m.id, { name: v })} />
                <Field
                  label={t("memberPhone")}
                  type="tel"
                  value={m.phone}
                  max={LIMITS.phone}
                  onChange={(v) => patch(m.id, { phone: cleanPhone(v) })}
                />
                <Field
                  label={t("memberRole")}
                  value={m.role}
                  max={LIMITS.role}
                  placeholder={t("memberRolePh")}
                  onChange={(v) => patch(m.id, { role: v })}
                />
              </div>
              <Row>
                <Button
                  variant="ghost"
                  onClick={() => setPlan((p) => ({ ...p, members: p.members.filter((x) => x.id !== m.id) }))}
                >
                  {t("removeMember")}
                </Button>
              </Row>
            </fieldset>
          </li>
        ))}
      </ul>
      <Row>
        <Button
          disabled={full}
          onClick={() =>
            setPlan((p) => ({ ...p, members: [...p.members, { id: newId(), name: "", phone: "", role: "", medical: "" }] }))
          }
        >
          {t("addMember")}
        </Button>
        {full ? <span className="small muted">{t("membersMax", { n: LIMITS.members })}</span> : null}
      </Row>
    </Stack>
  );
}

function MeetingStep({ plan, setPlan, t }: StepProps) {
  const set = (k: keyof HouseholdPlan["meeting"], v: string) => setPlan((p) => ({ ...p, meeting: { ...p.meeting, [k]: v } }));
  return (
    <Stack>
      <p>{t("meetingIntro")}</p>
      <Field label={t("meetingNear")} placeholder={t("meetingNearPh")} value={plan.meeting.near} max={LIMITS.short} onChange={(v) => set("near", v)} />
      <Field
        label={t("meetingOutside")}
        placeholder={t("meetingOutsidePh")}
        value={plan.meeting.outside}
        max={LIMITS.short}
        onChange={(v) => set("outside", v)}
      />
      <Field
        label={t("meetingAssembly")}
        placeholder={t("meetingAssemblyPh")}
        value={plan.meeting.assembly}
        max={LIMITS.short}
        onChange={(v) => set("assembly", v)}
      />
      <Field
        label={t("bagLocation")}
        placeholder={t("bagLocationPh")}
        value={plan.bagLocation}
        max={LIMITS.short}
        onChange={(v) => setPlan((p) => ({ ...p, bagLocation: v }))}
      />
    </Stack>
  );
}

function ContactFields({
  title,
  contact,
  onChange,
  t,
}: {
  title: string;
  contact: PlanContact;
  onChange: (c: PlanContact) => void;
  t: PT;
}) {
  return (
    <fieldset className="prep-fieldset">
      <legend>{title}</legend>
      <div className="prep-grid">
        <Field label={t("contactName")} value={contact.name} max={LIMITS.name} onChange={(v) => onChange({ ...contact, name: v })} />
        <Field
          label={t("contactPhone")}
          type="tel"
          value={contact.phone}
          max={LIMITS.phone}
          onChange={(v) => onChange({ ...contact, phone: cleanPhone(v) })}
        />
        <Field label={t("contactPlace")} value={contact.place} max={LIMITS.short} onChange={(v) => onChange({ ...contact, place: v })} />
      </div>
    </fieldset>
  );
}

function ContactsStep({ plan, setPlan, t }: StepProps) {
  return (
    <Stack>
      <p>{t("contactsIntro")}</p>
      <ContactFields title={t("outOfArea")} contact={plan.outOfArea} t={t} onChange={(c) => setPlan((p) => ({ ...p, outOfArea: c }))} />
      <ContactFields title={t("inCity")} contact={plan.inCity} t={t} onChange={(c) => setPlan((p) => ({ ...p, inCity: c }))} />
    </Stack>
  );
}

function MedicalStep({ plan, setPlan, t }: StepProps) {
  return (
    <Stack>
      <p>{t("medicalIntro")}</p>
      <p className="small prep-note">{t("medicalPrivacy")}</p>
      <Field
        label={t("medicalHousehold")}
        placeholder={t("medicalHouseholdPh")}
        value={plan.medical.notes}
        max={LIMITS.text}
        multiline
        onChange={(v) => setPlan((p) => ({ ...p, medical: { notes: v } }))}
      />
      <h3 className="prep-h3">{t("medicalPerMember")}</h3>
      {plan.members.length === 0 ? <p className="muted small">{t("medicalNoMembers")}</p> : null}
      {plan.members.map((m, i) => (
        <Field
          key={m.id}
          label={`${m.name || t("memberLabel", { n: i + 1 })}: ${t("memberMedical")}`}
          placeholder={t("memberMedicalPh")}
          value={m.medical}
          max={LIMITS.text}
          onChange={(v) => setPlan((p) => ({ ...p, members: p.members.map((x) => (x.id === m.id ? { ...x, medical: v } : x)) }))}
        />
      ))}
    </Stack>
  );
}

function ReviewStep({
  plan,
  t,
  lang,
  onReviewed,
  onEdit,
}: {
  plan: HouseholdPlan;
  t: PT;
  lang: "tr" | "en";
  onReviewed: () => void;
  onEdit: (stepIdx: number) => void;
}) {
  if (!planHasContent(plan)) return <p className="muted">{t("reviewEmpty")}</p>;
  const dash = t("notSet");
  const contact = (c: PlanContact) => [c.name, c.phone, c.place].filter(Boolean).join(" · ") || dash;
  return (
    <Stack>
      <p>{t("reviewIntro")}</p>
      {reviewDue(plan) ? (
        <p className="prep-warn" role="status">
          {t("reviewDue")}
        </p>
      ) : null}
      <dl className="kv">
        <dt>
          <button type="button" className="prep-link" onClick={() => onEdit(0)}>
            {t("stepMembers")}
          </button>
        </dt>
        <dd>
          {plan.members.length
            ? plan.members.map((m) => [m.name, m.role, m.phone].filter(Boolean).join(" · ")).filter(Boolean).join("; ") || dash
            : dash}
        </dd>
        <dt>
          <button type="button" className="prep-link" onClick={() => onEdit(1)}>
            {t("meetingNear")}
          </button>
        </dt>
        <dd>{plan.meeting.near || dash}</dd>
        <dt>{t("meetingOutside")}</dt>
        <dd>{plan.meeting.outside || dash}</dd>
        <dt>{t("meetingAssembly")}</dt>
        <dd>{plan.meeting.assembly || dash}</dd>
        <dt>{t("bagLocation")}</dt>
        <dd>{plan.bagLocation || dash}</dd>
        <dt>
          <button type="button" className="prep-link" onClick={() => onEdit(2)}>
            {t("outOfArea")}
          </button>
        </dt>
        <dd>{contact(plan.outOfArea)}</dd>
        <dt>{t("inCity")}</dt>
        <dd>{contact(plan.inCity)}</dd>
        <dt>
          <button type="button" className="prep-link" onClick={() => onEdit(3)}>
            {t("medicalHousehold")}
          </button>
        </dt>
        <dd className="prep-pre">{plan.medical.notes || dash}</dd>
      </dl>
      <Row>
        <Button variant="primary" onClick={onReviewed}>
          {t("markReviewed")}
        </Button>
        {plan.reviewedAt ? <span className="small muted">{t("reviewedOn", { date: formatDate(plan.reviewedAt, lang) })}</span> : null}
      </Row>
    </Stack>
  );
}
