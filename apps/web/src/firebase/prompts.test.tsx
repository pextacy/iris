/**
 * F34: Remote Config prompt templates (prompt_<id> + prompts_version) and the guide-pack version notice.
 * Remote Config is mocked; no Firebase, no network.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { GenerateResult } from "./ai.ts";
import type { IrisRemoteConfig } from "./remoteConfig.ts";
import { I18nProvider } from "../i18n/index.ts";

const rc = vi.hoisted(() => ({
  overrides: {} as Partial<IrisRemoteConfig>,
  remote: new Map<string, string>(),
}));
const aiMock = vi.hoisted(() => ({ generate: vi.fn<(...args: unknown[]) => Promise<GenerateResult>>() }));

vi.mock("./remoteConfig.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./remoteConfig.ts")>();
  // Stable snapshot per overrides object (useSyncExternalStore needs referential stability).
  let last: { src: unknown; value: IrisRemoteConfig } | null = null;
  const getConfig = () => {
    if (!last || last.src !== rc.overrides) last = { src: rc.overrides, value: { ...orig.RC_DEFAULTS, ...rc.overrides } };
    return last.value;
  };
  return {
    ...orig,
    getConfig,
    getRemoteString: (key: string) => rc.remote.get(key) ?? null,
  };
});
vi.mock("./ai.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./ai.ts")>();
  return { ...orig, generate: aiMock.generate };
});

import { BUNDLED_PROMPTS, getPrompt, promptKey, promptsStatus, resolvePrompt } from "./prompts.ts";
import { extractStatus } from "../features/compose/extract.ts";
import { runDigest } from "../features/digest/run.ts";
import { runTriage } from "../features/desk/triage.ts";
import { GuidesVersionNotice } from "../features/guide/VersionNotice.tsx";
import SettingsPage from "../features/settings/Page.tsx";

function remoteTemplate(id: keyof typeof BUNDLED_PROMPTS, system: string): string {
  return JSON.stringify({ ...BUNDLED_PROMPTS[id], version: "2", system });
}

beforeEach(() => {
  rc.overrides = {};
  rc.remote.clear();
  aiMock.generate.mockReset();
  aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "no-ai", message: "x" } });
});

describe("getPrompt", () => {
  it("uses the bundled spec/prompts file by default (offline, no remote key)", () => {
    for (const id of Object.keys(BUNDLED_PROMPTS) as Array<keyof typeof BUNDLED_PROMPTS>) {
      expect(getPrompt(id)).toBe(BUNDLED_PROMPTS[id]);
    }
    expect(promptsStatus().remoteIds).toEqual([]);
  });

  it("ignores a remote template when prompts_version is not newer", () => {
    rc.remote.set(promptKey("guide_answer"), remoteTemplate("guide_answer", "Remote rules, JSON only."));
    rc.overrides = { prompts_version: "1" };
    expect(resolvePrompt("guide_answer").origin).toBe("bundled");
  });

  it("uses a valid newer remote template", () => {
    rc.remote.set(promptKey("guide_answer"), remoteTemplate("guide_answer", "Remote rules, JSON only."));
    rc.overrides = { prompts_version: "2" };
    expect(getPrompt("guide_answer").system).toBe("Remote rules, JSON only.");
    expect(promptsStatus()).toMatchObject({ remoteVersion: "2", remoteIds: ["guide_answer"] });
  });

  it("falls back to the bundled template when the remote one is invalid", () => {
    rc.overrides = { prompts_version: "3" };
    rc.remote.set(promptKey("translate"), JSON.stringify({ ...BUNDLED_PROMPTS.translate, user_template: "no fence {{target_lang}}" }));
    rc.remote.set(promptKey("digest"), "not json");
    rc.remote.set(promptKey("triage"), JSON.stringify({ ...BUNDLED_PROMPTS.triage, id: "digest" }));
    expect(getPrompt("translate")).toBe(BUNDLED_PROMPTS.translate);
    expect(getPrompt("digest")).toBe(BUNDLED_PROMPTS.digest);
    expect(getPrompt("triage")).toBe(BUNDLED_PROMPTS.triage);
  });
});

describe("features read prompts through getPrompt", () => {
  beforeEach(() => {
    rc.overrides = { prompts_version: "2" };
  });

  it("compose (status_extract)", async () => {
    rc.remote.set(promptKey("status_extract"), remoteTemplate("status_extract", "REMOTE status rules."));
    await extractStatus("we are fine", "en", "2026-11-26T10:00:00Z");
    const [task, prompt] = aiMock.generate.mock.calls[0] as [string, { system: string; user: string }];
    expect(task).toBe("status_extract");
    expect(prompt.system).toBe("REMOTE status rules.");
    expect(prompt.user).toContain("<<<DATA name=message>>>");
  });

  it("digest", async () => {
    rc.remote.set(promptKey("digest"), remoteTemplate("digest", "REMOTE digest rules."));
    await runDigest("Water at the school.", { lang: "en", source: "" });
    const [, prompt] = aiMock.generate.mock.calls[0] as [string, { system: string }];
    expect(prompt.system).toBe("REMOTE digest rules.");
  });

  it("desk (triage)", async () => {
    rc.remote.set(promptKey("triage"), remoteTemplate("triage", "REMOTE triage rules."));
    aiMock.generate.mockResolvedValue({ text: "", source: "none", error: { kind: "failed", message: "x" } });
    await runTriage([{ id: "m1", text: "Trapped under rubble at Ataturk St 5" }], "on-device");
    const call = aiMock.generate.mock.calls.find((c) => c[0] === "triage") as [string, { system: string }] | undefined;
    expect(call?.[1].system).toBe("REMOTE triage rules.");
  });
});

describe("guides_version notice", () => {
  it("renders nothing when versions match, the current version on request", () => {
    const { rerender } = render(
      <I18nProvider>
        <GuidesVersionNotice />
      </I18nProvider>,
    );
    expect(screen.queryByTestId("guides-version-notice")).toBeNull();
    rerender(
      <I18nProvider>
        <GuidesVersionNotice showCurrent />
      </I18nProvider>,
    );
    expect(screen.getByTestId("guides-version-current").textContent).toContain("up to date");
  });

  it("Settings shows the mismatch notice and the prompt source", async () => {
    rc.overrides = { guides_version: "2030.01.01", prompts_version: "2" };
    rc.remote.set(promptKey("guide_answer"), remoteTemplate("guide_answer", "Remote rules, JSON only."));
    await act(async () => {
      render(
        <I18nProvider>
          <MemoryRouter>
            <SettingsPage />
          </MemoryRouter>
        </I18nProvider>,
      );
    });
    expect(screen.getByTestId("guides-version-notice").textContent).toMatch(/2030\.01\.01 announced/);
    expect(screen.getByText(/Remote Config version 2 \(guide_answer\)/)).toBeTruthy();
  });
});
