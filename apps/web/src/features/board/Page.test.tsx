/**
 * Compose -> board hand-off (iris.lastStatus), offline with the placeholder Firebase config.
 * Nothing is sent automatically: the board only shows the prepared status and adds it on a tap.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { decodeStatus, encodeStatus } from "@iris/core";
import { App } from "../../App.tsx";

async function renderAt(path: string) {
  window.history.pushState({}, "", path);
  await act(async () => {
    render(<App />);
  });
}

function mineCard(): HTMLElement {
  const h = screen.getByRole("heading", { name: "My status" });
  const card = h.closest("section, .card");
  if (!card) throw new Error("my status card not found");
  return card as HTMLElement;
}

describe("Board 'My status' hand-off", () => {
  it("shows the status prepared on the compose page and adds it to the board on tap", async () => {
    await renderAt("/compose");
    await screen.findByRole("heading", { level: 1, name: "Write a status" });
    fireEvent.click(screen.getByRole("button", { name: "Need help" }));
    const link = screen.getByRole("link", { name: "Open in SMS app" });
    link.addEventListener("click", (e) => e.preventDefault());
    fireEvent.click(link);
    const saved = JSON.parse(localStorage.getItem("iris.lastStatus") ?? "null") as { code: string };
    expect(decodeStatus(saved.code).ok).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Family board" }));
    });
    await screen.findByRole("heading", { level: 1, name: "Family board" });
    const card = mineCard();
    expect(within(card).getByText(saved.code)).toBeTruthy();
    // No family joined offline: nothing to publish, only a local add.
    expect(within(card).queryByRole("button", { name: "Send to family group" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Add to my board" }));
    expect(within(mineCard()).getByText("On board")).toBeTruthy();
  });

  it("ignores a garbled hand-off value", async () => {
    const enc = encodeStatus({ state: "S", needs: [], t: "2026-11-18T06:00:00Z" });
    if (!enc.ok) throw new Error(enc.message);
    // Corrupt the CRC (last characters) so the code no longer validates.
    const broken = enc.code.slice(0, -1) + (enc.code.endsWith("A") ? "B" : "A");
    localStorage.setItem("iris.lastStatus", JSON.stringify({ code: broken, t: "2026-11-18T06:00:00Z" }));
    await renderAt("/board");
    await screen.findByRole("heading", { level: 1, name: "Family board" });
    expect(within(mineCard()).getByText("You have not prepared a status yet.")).toBeTruthy();
  });
});

describe("Board 'Scan QR' (F32)", () => {
  beforeEach(() => {
    // jsdom has no media playback.
    Object.defineProperty(HTMLMediaElement.prototype, "play", { configurable: true, value: () => Promise.resolve() });
  });

  function code(): string {
    const enc = encodeStatus({ state: "S", needs: [], t: "2026-11-18T06:00:00Z", name: "Ayse" });
    if (!enc.ok) throw new Error(enc.message);
    return enc.code;
  }

  it("is hidden when BarcodeDetector is not supported", async () => {
    await renderAt("/board");
    await screen.findByRole("heading", { level: 1, name: "Family board" });
    expect(screen.queryByRole("button", { name: "Scan QR" })).toBeNull();
  });

  it("scans a board link with the camera, prefills the box and adds it only on confirm (origin qr)", async () => {
    const c = code();
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream);
    const detect = vi.fn(async () => [{ rawValue: `https://iris.example/board?code=${encodeURIComponent(c)}` }]);
    class FakeDetector {
      detect = detect;
    }
    vi.stubGlobal("BarcodeDetector", FakeDetector);
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    try {
      await renderAt("/board");
      await screen.findByRole("heading", { level: 1, name: "Family board" });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Scan QR" }));
      });
      const box = (await screen.findByDisplayValue(c)) as HTMLTextAreaElement;
      expect(box.value).toBe(c);
      expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: "environment" }, audio: false });
      expect(stopTrack).toHaveBeenCalled(); // camera released after the read
      expect(screen.getByText(/read from the QR was placed in the box/)).toBeTruthy();
      // Nothing is added until the user confirms.
      expect(localStorage.getItem("iris.board")?.includes(c) ?? false).toBe(false);
      fireEvent.click(screen.getByRole("button", { name: "Add to board" }));
      const people = screen.getByRole("heading", { name: /^People/ }).closest("section")!;
      expect(within(people as HTMLElement).getByText("QR")).toBeTruthy();
    } finally {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  it("shows a message when camera permission is denied", async () => {
    const getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
    });
    vi.stubGlobal("BarcodeDetector", class {
      detect = vi.fn(async () => []);
    });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
    try {
      await renderAt("/board");
      await screen.findByRole("heading", { level: 1, name: "Family board" });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Scan QR" }));
      });
      expect(await screen.findByText(/Camera permission was not given/)).toBeTruthy();
    } finally {
      Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });
});

describe("Board link / share-target prefill", () => {
  function code(name: string): string {
    const enc = encodeStatus({ state: "H", needs: ["W"], t: "2026-11-18T06:00:00Z", name });
    if (!enc.ok) throw new Error(enc.message);
    return enc.code;
  }

  it("prefills text shared to the installed app (title + text) and adds it only on confirm", async () => {
    const c = code("Mert");
    const q = new URLSearchParams({ title: "SMS from Mert", text: `${c} Mert: yardim lazim` });
    await renderAt(`/board?${q.toString()}`);
    await screen.findByRole("heading", { level: 1, name: "Family board" });
    const box = screen.getByRole("textbox", { name: "SMS or chat text" }) as HTMLTextAreaElement;
    expect(box.value).toContain(c);
    expect(box.value).toContain("SMS from Mert");
    expect(window.location.search).toBe("");
    expect(localStorage.getItem("iris.board.v1")?.includes(c) ?? false).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add to board" }));
    const people = screen.getByRole("heading", { name: /^People/ }).closest("section")!;
    expect(within(people as HTMLElement).getByText("SMS")).toBeTruthy();
  });

  it("marks a status opened from a QR board link (?code=) as origin QR", async () => {
    const c = code("Deniz");
    await renderAt(`/board?code=${encodeURIComponent(c)}`);
    await screen.findByRole("heading", { level: 1, name: "Family board" });
    expect(screen.getByDisplayValue(c)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add to board" }));
    const people = screen.getByRole("heading", { name: /^People/ }).closest("section")!;
    expect(within(people as HTMLElement).getByText("QR")).toBeTruthy();
  });
});
