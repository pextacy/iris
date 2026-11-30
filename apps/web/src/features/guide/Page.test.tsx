/**
 * Guide Q&A integration tests with the AI layer mocked (no Firebase, no network).
 * Covers: below-threshold questions -> "Not in the guide — call 112", Remote Config threshold, medical
 * questions routed to 112, passages-only fallback with no AI, verified quoted answers, and rejection of
 * answers that are not verbatim guide text.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DATA_FENCE_OPEN } from "@iris/core";
import type { GenerateResult, OnDeviceAvailability } from "../../firebase/ai.ts";
import type { IrisRemoteConfig } from "../../firebase/remoteConfig.ts";
import { I18nProvider } from "../../i18n/index.ts";

const aiMock = vi.hoisted(() => ({
  generate: vi.fn<(...args: unknown[]) => Promise<GenerateResult>>(),
  getOnDeviceAvailability: vi.fn<(force?: boolean) => Promise<OnDeviceAvailability>>(),
}));
const rcOverride = vi.hoisted(() => ({ value: {} as Partial<IrisRemoteConfig> }));
const cloudMock = vi.hoisted(() => ({ value: false }));

vi.mock("../../hooks/useCloud.ts", () => ({ useCloudAvailable: () => cloudMock.value }));

vi.mock("../../firebase/ai.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../../firebase/ai.ts")>();
  return { ...orig, generate: aiMock.generate, getOnDeviceAvailability: aiMock.getOnDeviceAvailability };
});

vi.mock("../../hooks/useRemoteConfig.ts", async () => {
  const { RC_DEFAULTS } = await import("../../firebase/remoteConfig.ts");
  return { useRemoteConfig: () => ({ ...RC_DEFAULTS, ...rcOverride.value }) };
});

import GuidePage from "./Page.tsx";
import { retrieve, retrievalOptions } from "./answer.ts";
import { collapseWs } from "./highlight.ts";
import { RC_DEFAULTS } from "../../firebase/remoteConfig.ts";

function renderPage() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={["/guide"]}>
        <GuidePage />
      </MemoryRouter>
    </I18nProvider>,
  );
}

async function ask(question: string) {
  fireEvent.change(screen.getByRole("textbox", { name: "Your question" }), { target: { value: question } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  });
}

function call112Links(): HTMLAnchorElement[] {
  return screen.queryAllByRole("link", { name: "Call 112" }) as HTMLAnchorElement[];
}

const GAS_Q = "I smell gas, what should I do?";

beforeEach(() => {
  rcOverride.value = {};
  cloudMock.value = false;
  aiMock.generate.mockReset();
  aiMock.getOnDeviceAvailability.mockReset();
  aiMock.getOnDeviceAvailability.mockResolvedValue("unsupported");
  aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "no-ai", message: "none" } });
  // The page focuses the result inside requestAnimationFrame.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
});

describe("GuidePage retrieval gate", () => {
  it("shows 'Not in the guide — call 112' for an off-topic question and never calls the model", async () => {
    renderPage();
    await ask("zqxv flibbertigibbet quantum yodel");
    expect(await screen.findByRole("heading", { name: "Not in the guide — call 112" })).toBeTruthy();
    const links = call112Links();
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((a) => a.getAttribute("href") === "tel:112")).toBe(true);
    expect(aiMock.generate).not.toHaveBeenCalled();
  });

  it("uses the Remote Config retrieval_threshold: an on-topic question below it is also not in the guide", async () => {
    const opts = retrievalOptions(RC_DEFAULTS);
    const r = retrieve(GAS_Q, "en", opts);
    expect(r.kind).toBe("hits"); // with defaults the question is answerable
    rcOverride.value = { retrieval_threshold: 99 };
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Not in the guide — call 112" })).toBeTruthy();
    expect(aiMock.generate).not.toHaveBeenCalled();
  });

  it("reads the Remote Config relevance-guard keys and passes them to retrieval", () => {
    const defaults = retrievalOptions(RC_DEFAULTS);
    expect(defaults.minMatchedTerms).toBe(RC_DEFAULTS.retrieval_min_matched_terms);
    expect(defaults.minCoverage).toBe(RC_DEFAULTS.retrieval_min_coverage);
    expect(retrieve("best pizza recipe", "en", defaults).kind).toBe("not-in-guide");
    const loose = retrievalOptions({ ...RC_DEFAULTS, retrieval_min_matched_terms: 1 });
    expect(loose.minMatchedTerms).toBe(1);
    expect(retrieve("best pizza recipe", "en", loose).kind).toBe("hits");
    const garbage = retrievalOptions({ retrieval_min_matched_terms: "x", retrieval_min_coverage: Number.NaN });
    expect(garbage.minMatchedTerms).toBe(2);
    expect(garbage.minCoverage).toBe(0.5);
  });

  it("routes a medical diagnosis question to 112 without asking the model", async () => {
    renderPage();
    await ask("What medicine dose should I take for my chest pain?");
    expect(await screen.findByRole("heading", { name: /medical diagnosis — call 112/ })).toBeTruthy();
    expect(call112Links().length).toBeGreaterThan(0);
    expect(aiMock.generate).not.toHaveBeenCalled();
  });
});

describe("GuidePage answers", () => {
  it("shows the stored passages only (rules badge) when no AI is available", async () => {
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Relevant guide sections" })).toBeTruthy();
    expect(screen.getByText(/AI is not available on this device/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Sections found \(\d\)/ })).toBeTruthy();
    expect(document.querySelector('[data-source="rules"]')).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Answer from the guide" })).toBeNull();
  });

  it("shows a verified answer quoted from a retrieved passage with the on-device badge", async () => {
    const r = retrieve(GAS_Q, "en", retrievalOptions(RC_DEFAULTS));
    if (r.kind !== "hits") throw new Error("expected hits");
    const top = r.hits[0]!.passage;
    const quote = collapseWs(top.text);
    aiMock.generate.mockResolvedValue({
      text: JSON.stringify({ answer: quote, passage_ids: [top.id], in_guide: true }),
      source: "on-device",
    });
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Answer from the guide" })).toBeTruthy();

    const [task, prompt] = aiMock.generate.mock.calls[0] as [string, { user: string }];
    expect(task).toBe("guide_answer");
    expect(prompt.user).toContain(`${DATA_FENCE_OPEN}question>>>`);
    expect(prompt.user).toContain(`${DATA_FENCE_OPEN}passages>>>`);
    expect(prompt.user).toContain(top.id);
    expect(document.querySelector('[data-source="on-device"]')).toBeTruthy();
  });

  it("explains a model failure in the UI language, not with an internal error code", async () => {
    localStorage.setItem("iris.lang", "tr");
    aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "timeout", message: "t" } });
    renderPage();
    fireEvent.change(screen.getByRole("textbox", { name: "Sorunuz" }), { target: { value: "Gaz kokusu var, ne yapmalıyım?" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sor" }));
    });
    expect(await screen.findByText(/Yanıt üretilemedi \(zaman aşımı\)/)).toBeTruthy();
    expect(screen.queryByText(/timeout/)).toBeNull();
  });

  it("rejects an answer that is not verbatim guide text and shows the passages instead", async () => {
    aiMock.generate.mockResolvedValue({
      text: JSON.stringify({
        answer: "Light a match to find the leak, then open every gas valve to release the pressure quickly.",
        passage_ids: [],
        in_guide: true,
      }),
      source: "cloud",
    });
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByText(/could not be verified against the guide text/)).toBeTruthy();
    expect(screen.queryByText(/Light a match/)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Answer from the guide" })).toBeNull();
  });

  it("shows 'Not in the guide — call 112' when the model says the passages do not answer", async () => {
    aiMock.generate.mockResolvedValue({
      text: JSON.stringify({ answer: "Not in the guide — call 112", passage_ids: [], in_guide: false }),
      source: "on-device",
    });
    renderPage();
    await ask(GAS_Q);
    await waitFor(() => expect(screen.getByText(/passages found do not answer this question/)).toBeTruthy());
    expect(call112Links().length).toBeGreaterThan(0);
  });
});

describe("GuidePage longer explanation (F35)", () => {
  function gasHits() {
    const r = retrieve(GAS_Q, "en", retrievalOptions(RC_DEFAULTS));
    if (r.kind !== "hits") throw new Error("expected hits");
    return r.hits;
  }

  function mockByTask(explainReply: GenerateResult) {
    const hits = gasHits();
    const top = hits[0]!.passage;
    aiMock.generate.mockImplementation(async (...args: unknown[]) => {
      if (args[0] === "guide_explain") return explainReply;
      return {
        text: JSON.stringify({ answer: collapseWs(top.text), passage_ids: [top.id], in_guide: true }),
        source: "on-device",
      };
    });
    return hits;
  }

  it("offers it online after a quoted answer and shows a verified, cited cloud explanation", async () => {
    cloudMock.value = true;
    const hits = gasHits();
    const long = hits.slice(0, 2).map((h) => collapseWs(h.passage.text)).join(" ");
    mockByTask({
      text: JSON.stringify({ answer: long, passage_ids: hits.slice(0, 2).map((h) => h.passage.id), in_guide: true }),
      source: "cloud",
    });
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Answer from the guide" })).toBeTruthy();
    const button = await screen.findByRole("button", { name: "Explain in more detail" });
    await act(async () => {
      fireEvent.click(button);
    });
    await waitFor(() => expect(screen.queryByText(/Preparing a longer explanation/)).toBeNull());

    const call = aiMock.generate.mock.calls.find((c) => c[0] === "guide_explain") as
      | [string, { system: string; user: string }, { mode: string; schema: unknown }]
      | undefined;
    expect(call).toBeTruthy();
    const { InferenceMode } = await import("firebase/ai");
    expect(call![2].mode).toBe(InferenceMode.PREFER_IN_CLOUD);
    // Only the retrieved passages (and the question) go out, fenced as DATA.
    expect(call![1].user).toContain(`${DATA_FENCE_OPEN}passages>>>`);
    for (const h of hits) expect(call![1].user).toContain(`[${h.passage.id}]`);
    expect(call![1].system).toMatch(/ONLY from the official guide passages/);

    const heading = screen.getByRole("heading", { name: "Longer explanation" });
    const card = heading.closest(".card") ?? heading.parentElement!.parentElement!;
    expect(card.querySelector('[data-source="cloud"]')).toBeTruthy();
    expect(card.textContent).toContain(collapseWs(hits[1]!.passage.text).slice(0, 40));
    expect(card.textContent).toContain("Sources");
    expect(card.textContent).toContain("Source:");
  });

  it("refuses an explanation that is not verbatim guide text and points to the passages", async () => {
    cloudMock.value = true;
    mockByTask({
      text: JSON.stringify({ answer: "Gas leaks are harmless; keep cooking and ignore the smell entirely.", passage_ids: [], in_guide: true }),
      source: "cloud",
    });
    renderPage();
    await ask(GAS_Q);
    const button = await screen.findByRole("button", { name: "Explain in more detail" });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(await screen.findByText(/longer explanation could not be verified/)).toBeTruthy();
    expect(screen.queryByText(/keep cooking/)).toBeNull();
    expect(screen.getByRole("heading", { name: /Sections found/ })).toBeTruthy();
  });

  it("is not offered offline", async () => {
    cloudMock.value = false;
    mockByTask({ text: "", source: "none" });
    renderPage();
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Answer from the guide" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explain in more detail" })).toBeNull();
  });

  it("is never offered for out-of-guide, medical or unverified answers", async () => {
    cloudMock.value = true;
    renderPage();
    await ask("zqxv flibbertigibbet quantum yodel");
    expect(await screen.findByRole("heading", { name: "Not in the guide — call 112" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explain in more detail" })).toBeNull();

    await ask("What medicine dose should I take for my chest pain?");
    expect(await screen.findByRole("heading", { name: /medical diagnosis — call 112/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explain in more detail" })).toBeNull();

    aiMock.generate.mockResolvedValue({
      text: JSON.stringify({ answer: "Invented advice that is not in the guide at all, really.", passage_ids: [], in_guide: true }),
      source: "cloud",
    });
    await ask(GAS_Q);
    expect(await screen.findByText(/could not be verified against the guide text/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Explain in more detail" })).toBeNull();
    expect(aiMock.generate.mock.calls.some((c) => c[0] === "guide_explain")).toBe(false);
  });
});

describe("GuidePage guide-pack version notice (F34)", () => {
  it("is hidden when Remote Config guides_version matches the bundled pack", () => {
    renderPage();
    expect(screen.queryByTestId("guides-version-notice")).toBeNull();
  });

  it("shows a non-blocking notice when Remote Config announces another pack version", async () => {
    rcOverride.value = { guides_version: "2027.01.05" };
    renderPage();
    const notice = screen.getByTestId("guides-version-notice");
    expect(notice.textContent).toContain("2027.01.05");
    expect(notice.textContent).toContain(RC_DEFAULTS.guides_version);
    // Answers still work from the stored pack.
    await ask(GAS_Q);
    expect(await screen.findByRole("heading", { name: "Relevant guide sections" })).toBeTruthy();
  });
});
