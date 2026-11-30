import { lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { I18nProvider, useT } from "./i18n/index.ts";
import { commonMessages } from "./i18n/common.ts";
import { Layout } from "./ui/Layout.tsx";

const ComposePage = lazy(() => import("./features/compose/Page.tsx"));
const BoardPage = lazy(() => import("./features/board/Page.tsx"));
const GuidePage = lazy(() => import("./features/guide/Page.tsx"));
const DeskPage = lazy(() => import("./features/desk/Page.tsx"));
const DigestPage = lazy(() => import("./features/digest/Page.tsx"));
const PreparePage = lazy(() => import("./features/prepare/Page.tsx"));
const SettingsPage = lazy(() => import("./features/settings/Page.tsx"));

function NotFound() {
  const t = useT(commonMessages);
  return <p>{t("notFound")}</p>;
}

export function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Navigate to="/compose" replace />} />
            <Route path="compose" element={<ComposePage />} />
            <Route path="board" element={<BoardPage />} />
            <Route path="guide" element={<GuidePage />} />
            <Route path="desk" element={<DeskPage />} />
            <Route path="digest" element={<DigestPage />} />
            <Route path="prepare" element={<PreparePage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </I18nProvider>
  );
}
