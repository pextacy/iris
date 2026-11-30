/**
 * Offline mode with the committed placeholder config (config/firebase.json = REPLACE_ME).
 * Nothing is mocked: the real Firebase layer must stay off, every route must render without crashing,
 * and cloud-only features must say "cloud unavailable" instead of failing.
 */
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { App } from "./App.tsx";
import { firebaseConfig, isFirebaseConfigured } from "./firebase/config.ts";
import { getFirebaseApp } from "./firebase/app.ts";
import { initFirebase } from "./firebase/index.ts";
import { getFirebaseStatus, isCloudPossible } from "./firebase/status.ts";
import { generate, isCloudAvailable } from "./firebase/ai.ts";

const ROUTES: ReadonlyArray<[path: string, heading: RegExp]> = [
  ["/compose", /Write a status/],
  ["/board", /Family board/],
  ["/guide", /^Guide$/],
  ["/desk", /Volunteer desk/],
  ["/digest", /Announcement digest/],
  ["/prepare", /^Prepare$/],
  ["/settings", /^Settings$/],
];

async function renderAt(path: string) {
  window.history.pushState({}, "", path);
  let utils!: ReturnType<typeof render>;
  await act(async () => {
    utils = render(<App />);
  });
  return utils;
}

describe("offline mode (placeholder Firebase config)", () => {
  it("treats REPLACE_ME config as not configured and never creates a Firebase app", () => {
    expect(firebaseConfig.apiKey).toContain("REPLACE_ME");
    expect(isFirebaseConfigured).toBe(false);
    expect(() => initFirebase()).not.toThrow();
    expect(getFirebaseApp()).toBeNull();
    const s = getFirebaseStatus();
    expect(s.configured).toBe(false);
    expect(s.appReady).toBe(false);
    expect(s.auth).toBe("off");
    expect(s.firestore).toBe("off");
    expect(isCloudPossible(s)).toBe(false);
    expect(isCloudAvailable()).toBe(false);
  });

  it("generate() resolves to source 'none' (no throw) without Firebase or an on-device model", async () => {
    const res = await generate("status_extract", { system: "s", user: "u" });
    expect(res.source).toBe("none");
    expect(res.text).toBe("");
    expect(res.error?.kind).toBe("no-ai");
    const cloudOnly = await generate("digest", "x");
    expect(cloudOnly.source).toBe("none");
  });

  it.each(ROUTES)("renders %s without crashing, with the 112 banner", async (path, heading) => {
    await renderAt(path);
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
    expect(screen.queryByText("This page could not open")).toBeNull();
    const call = screen.getAllByRole("link", { name: "Call 112" });
    expect(call.some((a) => a.getAttribute("href") === "tel:112")).toBe(true);
  });

  it("Settings reports offline-only mode", async () => {
    await renderAt("/settings");
    expect(await screen.findByText("Not configured — offline-only mode")).toBeTruthy();
  });

  it("the announcement digest (cloud-preferred) shows cloud unavailable", async () => {
    await renderAt("/digest");
    await screen.findByRole("heading", { level: 1, name: /Announcement digest/ });
    expect(screen.getAllByText("Cloud unavailable").length).toBeGreaterThan(0);
  });

  it("follows the UI language switch and sets <html lang>", async () => {
    localStorage.setItem("iris.lang", "tr");
    await renderAt("/compose");
    expect(await screen.findByRole("heading", { level: 1, name: "Durum yaz" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("tr");
    const en = screen.getByRole("button", { name: "EN" });
    await act(async () => {
      fireEvent.click(en);
    });
    await waitFor(() => expect(document.documentElement.lang).toBe("en"));
    expect(await screen.findByRole("heading", { level: 1, name: "Write a status" })).toBeTruthy();
  });

  it("redirects / to the composer", async () => {
    await renderAt("/");
    expect(await screen.findByRole("heading", { level: 1, name: /Write a status/ })).toBeTruthy();
    expect(window.location.pathname).toBe("/compose");
  });
});
