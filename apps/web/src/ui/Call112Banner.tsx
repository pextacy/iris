import { commonMessages } from "../i18n/common.ts";
import { useT } from "../i18n/index.ts";

/** Persistent reminder that Iris is not an emergency service; one tap opens the dialer. */
export function Call112Banner({ compact = false }: { compact?: boolean }) {
  const t = useT(commonMessages);
  return (
    <aside className="banner banner-112" aria-label={t("call112Title")}>
      <div style={{ flex: 1 }}>
        <p className="banner-title">{t("call112Title")}</p>
        {compact ? null : <p className="banner-body small">{t("call112Body")}</p>}
      </div>
      <a className="btn btn-danger" href="tel:112">
        {t("call112Action")}
      </a>
    </aside>
  );
}
