import { NavLink, Outlet, useLocation } from "react-router-dom";
import { Suspense } from "react";
import { commonMessages } from "../i18n/common.ts";
import { useT } from "../i18n/index.ts";
import { LanguageSwitch } from "./LanguageSwitch.tsx";
import { OfflineBanner } from "./OfflineBanner.tsx";
import { Call112Banner } from "./Call112Banner.tsx";
import { PageErrorBoundary } from "./ErrorBoundary.tsx";

type NavKey = "navCompose" | "navBoard" | "navGuide" | "navDesk" | "navDigest" | "navPrepare" | "navSettings";

export const NAV_ITEMS: ReadonlyArray<{ to: string; key: NavKey }> = [
  { to: "/compose", key: "navCompose" },
  { to: "/board", key: "navBoard" },
  { to: "/guide", key: "navGuide" },
  { to: "/desk", key: "navDesk" },
  { to: "/digest", key: "navDigest" },
  { to: "/prepare", key: "navPrepare" },
  { to: "/settings", key: "navSettings" },
];

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="112" fill="#0f1720" />
      <g fill="none" strokeLinecap="round" strokeWidth="34">
        <path d="M96 352a160 160 0 0 1 320 0" stroke="#e86a4f" />
        <path d="M150 352a106 106 0 0 1 212 0" stroke="#f2c14e" />
        <path d="M204 352a52 52 0 0 1 104 0" stroke="#5cc8a8" />
      </g>
      <circle cx="256" cy="352" r="14" fill="#f4f6f8" />
    </svg>
  );
}

export function Layout() {
  const t = useT(commonMessages);
  const location = useLocation();
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        {t("skipToContent")}
      </a>
      <header className="topbar">
        <NavLink to="/compose" className="brand">
          <BrandMark />
          <span style={{ minWidth: 0 }}>
            <span className="brand-name">{t("appName")}</span>
            <span className="brand-tagline" style={{ display: "block" }}>
              {t("tagline")}
            </span>
          </span>
        </NavLink>
        <LanguageSwitch />
      </header>
      <div className="body shell-columns">
        <nav className="nav" aria-label={t("navLabel")}>
          <ul>
            {NAV_ITEMS.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to}>{t(item.key)}</NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="main" tabIndex={-1}>
          <div className="main-inner">
            <OfflineBanner />
            <PageErrorBoundary
              resetKey={location.pathname}
              title={t("pageErrorTitle")}
              body={t("pageErrorBody")}
              retry={t("pageErrorRetry")}
            >
              <Suspense fallback={<p className="muted">{t("loading")}</p>}>
                <Outlet />
              </Suspense>
            </PageErrorBoundary>
            <Call112Banner compact />
          </div>
        </main>
      </div>
    </div>
  );
}
