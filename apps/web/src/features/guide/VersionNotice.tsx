/**
 * Guide-pack version notice: Remote Config `guides_version` vs the pack bundled with this build.
 * Non-blocking: answers keep quoting the stored pack (with its own source and date); the notice only says that
 * another pack version has been announced. Hidden when versions match or either side is unknown.
 */
import { compareGuidesVersions, type Lang } from "@iris/core";
import { guideVersionMessages } from "../../i18n/guide.ts";
import { useT } from "../../i18n/index.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import { PACKS } from "./packs.ts";

/** Bundled pack versions (all languages, or one). */
export function bundledGuideVersions(lang?: Lang): string[] {
  return lang ? [PACKS[lang].version] : Object.values(PACKS).map((p) => p.version);
}

export function GuidesVersionNotice({ lang, showCurrent = false }: { lang?: Lang; showCurrent?: boolean }) {
  const t = useT(guideVersionMessages);
  const rc = useRemoteConfig();
  const status = compareGuidesVersions(bundledGuideVersions(lang), rc.guides_version);
  if (status.kind === "differs") {
    return (
      <p
        className="small"
        role="status"
        data-testid="guides-version-notice"
        style={{ margin: 0, padding: "8px 12px", borderLeft: "4px solid var(--help)", background: "var(--help-bg)", borderRadius: "var(--radius-sm)" }}
      >
        {t("guidesVersionDiffers", { bundled: status.bundled, latest: status.latest })}
      </p>
    );
  }
  if (showCurrent && status.kind === "current") {
    return (
      <p className="small muted" data-testid="guides-version-current">
        {t("guidesVersionCurrent", { version: status.version })}
      </p>
    );
  }
  return null;
}
