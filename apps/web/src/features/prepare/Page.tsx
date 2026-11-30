/**
 * Prepare mode (before a disaster): household plan wizard, go-bag checklist quoted from the stored guide
 * pack, printable sheet, ready-made "I'm safe" SMS and optional family sync. Fully offline; the only
 * network use is the user-triggered family sync.
 */
import { useEffect, useState } from "react";
import { prepareMessages } from "../../i18n/prepare.ts";
import { useLang, useT } from "../../i18n/index.ts";
import { readLocal, writeLocal } from "../../firebase/storage.ts";
import { PageHeader, Pill, Stack } from "../../ui/index.ts";
import { GoBag, goBagProgress } from "./GoBag.tsx";
import { PlanWizard } from "./PlanWizard.tsx";
import { ShareTab } from "./ShareTab.tsx";
import { reviewDue, usePrepareState } from "./store.ts";
import "./prepare.css";

type Tab = "plan" | "bag" | "share";
const TABS: readonly Tab[] = ["plan", "bag", "share"];
const TAB_KEY = "iris.prepare.tab";
const TAB_LABEL = { plan: "tabPlan", bag: "tabBag", share: "tabShare" } as const;

function initialTab(): Tab {
  const v = readLocal(TAB_KEY);
  return v === "bag" || v === "share" ? v : "plan";
}

export default function PreparePage() {
  const t = useT(prepareMessages);
  const { lang } = useLang();
  const [state, update] = usePrepareState();
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => writeLocal(TAB_KEY, tab), [tab]);

  const { done, total } = goBagProgress(state, lang);

  return (
    <div className="prep-page">
      <PageHeader title={t("title")}>
        {reviewDue(state.plan) ? <Pill tone="warn">{t("stepReview")}</Pill> : null}
        <Pill tone={total > 0 && done === total ? "ok" : "neutral"}>{t("bagProgress", { done, total })}</Pill>
      </PageHeader>
      <Stack>
        <div className="no-print">
          <p>{t("intro")}</p>
          <p className="small muted">{t("localOnly")}</p>
        </div>

        <div className="segmented prep-tabs no-print" role="group" aria-label={t("tabsLabel")}>
          {TABS.map((k) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>
              {t(TAB_LABEL[k])}
            </button>
          ))}
        </div>

        {tab === "plan" ? <PlanWizard state={state} update={update} t={t} /> : null}
        {tab === "bag" ? <GoBag state={state} update={update} t={t} /> : null}
        {tab === "share" ? <ShareTab state={state} update={update} t={t} /> : null}
      </Stack>
    </div>
  );
}
