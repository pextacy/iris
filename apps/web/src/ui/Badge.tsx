import type { ResultSource } from "@iris/core";
import { commonMessages } from "../i18n/common.ts";
import { useT } from "../i18n/index.ts";

export type BadgeSource = ResultSource | "none";

/** Shows where an AI result came from: on-device, cloud, or deterministic rules. 'none' renders nothing. */
export function SourceBadge({ source }: { source: BadgeSource }) {
  const t = useT(commonMessages);
  if (source === "none") return null;
  const cls = source === "on-device" ? "badge-device" : source === "cloud" ? "badge-cloud" : "badge-rules";
  const label = source === "on-device" ? t("badgeOnDevice") : source === "cloud" ? t("badgeCloud") : t("badgeRules");
  const hint =
    source === "on-device" ? t("badgeOnDeviceHint") : source === "cloud" ? t("badgeCloudHint") : t("badgeRulesHint");
  return (
    <span className={`badge ${cls}`} title={hint} data-source={source}>
      <span className="badge-dot" aria-hidden="true" />
      {label}
      <span className="visually-hidden">. {hint}</span>
    </span>
  );
}

export type PillTone = "ok" | "warn" | "bad" | "neutral";

/** Generic status pill used in diagnostics. */
export function Pill({ tone, children }: { tone: PillTone; children: React.ReactNode }) {
  const cls = tone === "ok" ? "badge-ok" : tone === "warn" ? "badge-warn" : tone === "bad" ? "badge-bad" : "badge-rules";
  return <span className={`badge ${cls}`}>{children}</span>;
}
