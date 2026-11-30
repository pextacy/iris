import { useOnline } from "../hooks/useOnline.ts";
import { commonMessages } from "../i18n/common.ts";
import { useT } from "../i18n/index.ts";

/** Shown while navigator is offline. Reassures that offline features still work. */
export function OfflineBanner() {
  const online = useOnline();
  const t = useT(commonMessages);
  if (online) return null;
  return (
    <div className="banner banner-offline" role="status" aria-live="polite">
      <div>
        <p className="banner-title">{t("offlineTitle")}</p>
        <p className="banner-body">{t("offlineBody")}</p>
      </div>
    </div>
  );
}

/** Inline notice for a cloud-only feature that cannot run right now. */
export function CloudUnavailable({ children }: { children?: React.ReactNode }) {
  const t = useT(commonMessages);
  return (
    <div className="banner banner-info" role="status">
      <div>
        <p className="banner-title">{t("cloudUnavailable")}</p>
        {children ? <p className="banner-body">{children}</p> : null}
      </div>
    </div>
  );
}
