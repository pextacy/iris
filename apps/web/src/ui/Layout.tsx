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
    <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
      <g fill="none" strokeLinecap="round" strokeWidth="3.2">
        <path d="M8 44a24 24 0 0 1 48 0" stroke="currentColor" opacity="0.28" />
        <path d="M16 44a16 16 0 0 1 32 0" stroke="currentColor" opacity="0.6" />
        <path d="M24 44a8 8 0 0 1 16 0" stroke="var(--accent)" />
      </g>
      <circle cx="32" cy="44" r="2.6" fill="currentColor" />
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
            <span className="brand-name" lang="en">iris</span>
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
