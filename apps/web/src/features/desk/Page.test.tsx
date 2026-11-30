/**
 * Volunteer desk integration tests with the AI layer mocked (no Firebase, no network).
 * Covers: the 50 demo messages triaged by the keyword rules when no model exists, on-device runs
 * (ONLY_ON_DEVICE, fenced DATA, no sender names sent), per-batch rule fallback, the privacy guard against a
 * cloud answer during an on-device run, and stopping model calls after a fatal error.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { InferenceMode } from "firebase/ai";
import { DATA_FENCE_OPEN, TRIAGE_LABELS, type TriageLabel } from "@iris/core";
import type { GenerateOptions, GenerateResult, OnDeviceAvailability } from "../../firebase/ai.ts";
import { I18nProvider } from "../../i18n/index.ts";
import { DEMO_MESSAGES } from "./demoMessages.ts";

const aiMock = vi.hoisted(() => ({
  generate: vi.fn<(task: string, prompt: { system?: string; user: string }, opts?: GenerateOptions) => Promise<GenerateResult>>(),
  getOnDeviceAvailability: vi.fn<(force?: boolean) => Promise<OnDeviceAvailability>>(),
  downloadOnDeviceModel: vi.fn<() => Promise<OnDeviceAvailability>>(),
}));

vi.mock("../../firebase/ai.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../firebase/ai.ts")>();
  return {
    ...orig,
    generate: aiMock.generate,
    getOnDeviceAvailability: aiMock.getOnDeviceAvailability,
    downloadOnDeviceModel: aiMock.downloadOnDeviceModel,
  };
});

import DeskPage from "./Page.tsx";

function renderPage() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/desk"]}>
        <DeskPage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

function resultItems(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("li.desk-item"));
}

function itemByIndex(n: number): HTMLElement {
  const el = resultItems().find((li) => li.querySelector(".desk-item-index")?.textContent === `#${n}`);
  if (!el) throw new Error(`item #${n} not found`);
  return el;
}

/** Positional ids (m1, m2, ...) present in a rendered triage prompt. */
function promptIds(user: string): string[] {
  return [...user.matchAll(/"id":"(m\d+)"/g)].map((m) => m[1]!);
}

async function loadDemoAndRun() {
  fireEvent.click(screen.getByRole("button", { name: "Load 50 demo messages" }));
  expect(screen.getByText(/Imported 50 messages/)).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Triage 50 messages" }));
  });
  expect(await screen.findByText(/Triaged 50 messages\./)).toBeTruthy();
}

beforeEach(() => {
  aiMock.generate.mockReset();
  aiMock.getOnDeviceAvailability.mockReset();
  aiMock.downloadOnDeviceModel.mockReset();
});

describe("DeskPage with no model (rules fallback)", () => {
  beforeEach(() => {
    aiMock.getOnDeviceAvailability.mockResolvedValue("unsupported");
    aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "no-ai", message: "none" } });
  });

  it("triages all 50 demo messages with the keyword rules and shows cloud unavailable", async () => {
    expect(DEMO_MESSAGES).toHaveLength(50);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Load 50 demo messages" }));
    expect(await screen.findByText("No on-device model; fixed keyword rules will be used.")).toBeTruthy();
    expect(screen.getByText("Cloud unavailable")).toBeTruthy();
    // No cloud offer / consent dialog without a reachable cloud.
    expect(screen.queryByRole("alertdialog")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Triage 50 messages" }));
    });
    expect(await screen.findByText(/Triaged 50 messages\./)).toBeTruthy();
    expect(screen.getByText("Source: 0 on-device · 0 cloud · 50 rules")).toBeTruthy();
    expect(aiMock.generate).not.toHaveBeenCalled();

    const items = resultItems();
    expect(items).toHaveLength(50);
    const labels = items.map((li) => li.dataset.label as TriageLabel);
    for (const l of labels) expect(TRIAGE_LABELS).toContain(l);
    expect(items.every((li) => li.querySelector('[data-source="rules"]'))).toBe(true);
    // Every input message appears exactly once.
    const indexes = items.map((li) => li.querySelector(".desk-item-index")?.textContent).sort();
    expect(new Set(indexes).size).toBe(50);

    // Filter chips count every label; their sum is the total.
    const chips = within(screen.getByRole("group", { name: /filter/i }));
    const sum = (["Rescue", "Medical", "Supplies", "Info", "Duplicate"] as const)
      .map((name) => Number(chips.getByRole("button", { name: new RegExp(`^${name}`) }).querySelector(".desk-chip-count")?.textContent))
      .reduce((a, b) => a + b, 0);
    expect(sum).toBe(50);

    // Spot checks on unambiguous demo messages.
    expect(itemByIndex(1).dataset.label).toBe("rescue"); // trapped under a collapsed building
    expect(itemByIndex(3).dataset.label).toBe("info"); // "we are fine, no injured"
    expect(itemByIndex(4).dataset.label).toBe("medical"); // bleeding, needs an ambulance
    // The rest of the urgency order: rescue before medical before info in the default sort.
    const order = labels.map((l) => ["rescue", "medical", "supplies", "info", "duplicate"].indexOf(l));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("lets the volunteer correct a label locally", async () => {
    renderPage();
    await loadDemoAndRun();
    const select = within(itemByIndex(3)).getByRole("combobox") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "rescue" } });
    expect(within(itemByIndex(3)).getByText("edited by volunteer")).toBeTruthy();
    expect(itemByIndex(3).dataset.label).toBe("rescue");
  });
});

describe("DeskPage with the on-device model", () => {
  beforeEach(() => {
    aiMock.getOnDeviceAvailability.mockResolvedValue("available");
  });

  it("runs ONLY_ON_DEVICE batches with fenced data and falls back to rules for a failed batch", async () => {
    let call = 0;
    aiMock.generate.mockImplementation(async (_task, prompt) => {
      call += 1;
      if (call === 2) return { text: "", source: "none", error: { kind: "blocked", message: "empty" } };
      const items = promptIds(prompt.user).map((id) => ({ id, label: "supplies", summary: "needs water" }));
      return { text: JSON.stringify({ items }), source: "on-device" };
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Load 50 demo messages" }));
    expect(
      await screen.findByText("The on-device model (Gemini Nano) will be used. Data stays on this computer."),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Triage 50 messages" }));
    });
    expect(await screen.findByText(/Triaged 50 messages\./)).toBeTruthy();

    expect(aiMock.generate.mock.calls.length).toBeGreaterThan(1);
    let sent = 0;
    for (const [task, prompt, opts] of aiMock.generate.mock.calls) {
      expect(task).toBe("triage");
      expect(opts?.mode).toBe(InferenceMode.ONLY_ON_DEVICE);
      expect(prompt.user).toContain(`${DATA_FENCE_OPEN}messages>>>`);
      for (const m of DEMO_MESSAGES) if (m.sender) expect(prompt.user).not.toContain(m.sender);
      sent += promptIds(prompt.user).length;
    }
    expect(sent).toBe(50);

    expect(screen.getByText(/did not answer 1 batches/)).toBeTruthy();
    const items = resultItems();
    expect(items).toHaveLength(50);
    const device = items.filter((li) => li.querySelector('[data-source="on-device"]')).length;
    const rules = items.filter((li) => li.querySelector('[data-source="rules"]')).length;
    expect(device + rules).toBe(50);
    expect(rules).toBeGreaterThan(0);
    expect(device).toBeGreaterThan(0);
    expect(items.some((li) => li.querySelector('[data-source="cloud"]'))).toBe(false);
  });

  it("never accepts a cloud answer during an on-device run", async () => {
    aiMock.generate.mockImplementation(async (_task, prompt) => ({
      text: JSON.stringify({ items: promptIds(prompt.user).map((id) => ({ id, label: "info", summary: "x" })) }),
      source: "cloud",
    }));
    renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load 50 demo messages" }));
    });
    await screen.findByText(/on-device model \(Gemini Nano\) will be used/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Triage 50 messages" }));
    });
    expect(await screen.findByText(/Triaged 50 messages\./)).toBeTruthy();
    expect(screen.getByText(/0 cloud · 50 rules/)).toBeTruthy();
    expect(document.querySelector('li.desk-item [data-source="cloud"]')).toBeNull();
  });

  it("stops calling the model after a fatal error and labels the rest with rules", async () => {
    aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "on-device-unavailable", message: "gone" } });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Load 50 demo messages" }));
    await screen.findByText(/on-device model \(Gemini Nano\) will be used/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Triage 50 messages" }));
    });
    expect(await screen.findByText(/Triaged 50 messages\./)).toBeTruthy();
    expect(aiMock.generate).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Source: 0 on-device · 0 cloud · 50 rules")).toBeTruthy();
  });
});

describe("DeskPage group corrections and per-incident export (F33)", () => {
  beforeEach(() => {
    aiMock.getOnDeviceAvailability.mockResolvedValue("unsupported");
    aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "no-ai", message: "none" } });
  });

  it("'Merge into…' joins another incident and the rescue request stays visible on the head", async () => {
    renderPage();
    await loadDemoAndRun();
    expect(itemByIndex(1).dataset.label).toBe("rescue");
    expect(itemByIndex(3).dataset.label).toBe("info");
    fireEvent.click(within(itemByIndex(1)).getByRole("button", { name: "Merge into… #1" }));
    const picker = within(itemByIndex(1)).getByLabelText("Incident to merge #1 into") as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: DEMO_MESSAGES[2]!.id } });
    fireEvent.click(within(itemByIndex(1)).getByRole("button", { name: "Merge" }));

    expect(itemByIndex(1).dataset.label).toBe("duplicate");
    expect(within(itemByIndex(1)).getByText("Duplicate of #3")).toBeTruthy();
    expect(within(itemByIndex(1)).getByText("group edited")).toBeTruthy();
    // The head is escalated: a rescue request never hides behind an info head.
    expect(itemByIndex(3).dataset.label).toBe("rescue");
    expect(within(itemByIndex(3)).getByText(/similar messages/)).toBeTruthy();
  });

  it("'Not a duplicate' takes a message out of its group and restores its own label", async () => {
    renderPage();
    await loadDemoAndRun();
    const dup = resultItems().find((li) => within(li).queryByRole("button", { name: /^Not a duplicate/ }));
    expect(dup).toBeTruthy();
    const index = Number(dup!.querySelector(".desk-item-index")!.textContent!.slice(1));
    expect(dup!.dataset.label).toBe("duplicate");
    fireEvent.click(within(dup!).getByRole("button", { name: `Not a duplicate #${index}` }));
    const after = itemByIndex(index);
    expect(after.dataset.label).not.toBe("duplicate");
    expect(within(after).queryByText(/Duplicate of/)).toBeNull();
    expect(within(after).queryByRole("button", { name: /^Not a duplicate/ })).toBeNull();
    expect(within(after).getByText("group edited")).toBeTruthy();
  });

  it("exports one CSV row per incident group (head + count)", async () => {
    const blobs: Blob[] = [];
    const created = vi.fn((b: Blob) => {
      blobs.push(b);
      return "blob:test";
    });
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: created });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPage();
    await loadDemoAndRun();
    const duplicates = resultItems().filter((li) => li.dataset.label === "duplicate").length;
    expect(duplicates).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Download CSV per incident" }));
    expect(created).toHaveBeenCalledTimes(1);
    const csv = (
      await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result));
        r.readAsText(blobs[0]!);
      })
    ).replace(/^\uFEFF/, "");
    const lines = csv.trim().split("\r\n");
    expect(lines[0]).toBe("index,id,label,count,member_ids,source,people,address,summary,sender,time,text");
    // One row per group: every message is a head or counted in one.
    expect(lines.length - 1).toBe(50 - duplicates);
    const counts = lines.slice(1).map((l) => Number(l.split(",")[3]));
    expect(counts.reduce((a, b) => a + b, 0)).toBe(50);
    expect(lines.slice(1).every((l) => l.split(",")[2] !== "duplicate")).toBe(true);
  });
});
