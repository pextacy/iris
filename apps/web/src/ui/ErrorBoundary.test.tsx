/**
 * PageErrorBoundary inside the real Layout: a crashing page leaves navigation and the 112 banner on
 * screen, shows a bilingual message with Reload, and a route change clears the error.
 */
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { I18nProvider } from "../i18n/index.ts";
import { Layout } from "./Layout.tsx";

function Boom(): never {
  throw new Error("page exploded");
}

function renderShell(lang: "tr" | "en") {
  localStorage.setItem("iris.lang", lang);
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/compose"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="compose" element={<Boom />} />
            <Route path="board" element={<h1>Board works</h1>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

describe("PageErrorBoundary", () => {
  it("keeps the shell, shows Reload, and resets on route change (EN)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    renderShell("en");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This page could not open");
    expect(screen.getByRole("button", { name: "Reload" })).toBeTruthy();
    // Shell survives.
    expect(screen.getByRole("navigation")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Call 112" }).getAttribute("href")).toBe("tel:112");
    expect(err).toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Family board" }));
    });
    expect(await screen.findByRole("heading", { name: "Board works" })).toBeTruthy();
    expect(screen.queryByText("This page could not open")).toBeNull();
  });

  it("shows the Turkish message when the UI is Turkish", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderShell("tr");
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("h2")?.textContent).toBe("Bu sayfa açılamadı");
    expect(alert.querySelector("button")?.textContent).toBe("Yeniden yükle");
    expect(screen.getByRole("link", { name: "112'yi ara" }).getAttribute("href")).toBe("tel:112");
  });
});
