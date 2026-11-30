/**
 * generate() routing and helpers, with the Firebase SDK and the Chrome Prompt API mocked
 * (no credentials, no network). Covers: hybrid modes per task, ONLY_ON_DEVICE through Firebase AI Logic
 * with fallback to the raw Prompt API, cloud -> on-device retry, timeouts, and cloudModelName() for
 * retired models.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIError, InferenceMode, InferenceSource } from "firebase/ai";
import type { IrisRemoteConfig } from "./remoteConfig.ts";

type Ai = typeof import("./ai.ts");

const sdk = vi.hoisted(() => ({
  app: null as object | null,
  generateContent: vi.fn<(input: unknown, opts?: unknown) => Promise<unknown>>(),
  getGenerativeModel: vi.fn(),
  getAI: vi.fn(() => ({ kind: "ai" })),
  initAppCheck: vi.fn(),
  config: {} as Partial<IrisRemoteConfig>,
}));

vi.mock("firebase/ai", async (importOriginal) => {
  const orig = await importOriginal<typeof import("firebase/ai")>();
  return { ...orig, getAI: sdk.getAI, getGenerativeModel: sdk.getGenerativeModel };
});

vi.mock("./app.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./app.ts")>();
  return { ...orig, getFirebaseApp: () => sdk.app };
});

vi.mock("./appcheck.ts", () => ({ initAppCheck: sdk.initAppCheck }));

vi.mock("./remoteConfig.ts", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./remoteConfig.ts")>();
  return { ...orig, getConfig: () => ({ ...orig.RC_DEFAULTS, ...sdk.config }) };
});

interface FakeSession {
  prompt: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}

function installLanguageModel(availability: string, reply = "device-reply"): { create: ReturnType<typeof vi.fn>; session: FakeSession } {
  const session: FakeSession = { prompt: vi.fn(async () => reply), destroy: vi.fn() };
  const create = vi.fn(async () => session);
  vi.stubGlobal("LanguageModel", { availability: vi.fn(async () => availability), create });
  return { create, session };
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
}

function sdkReply(text: string, source?: string) {
  sdk.generateContent.mockResolvedValue({ response: { text: () => text, inferenceSource: source } });
}

/** Fresh ai.ts (its availability cache and AI instance are module state) plus a fresh status store. */
async function load(opts: { configured: boolean; cloud: boolean }): Promise<Ai> {
  vi.resetModules();
  sdk.app = opts.configured ? { name: "[DEFAULT]" } : null;
  const status = await import("./status.ts");
  status.setFirebaseStatus({
    configured: opts.configured,
    appReady: opts.configured,
    appCheck: opts.configured && opts.cloud ? "debug" : "off",
  });
  return import("./ai.ts");
}

function lastParams(): { mode: string; inCloudParams?: { model: string; systemInstruction?: string } } {
  const call = sdk.getGenerativeModel.mock.calls.at(-1) as unknown[] | undefined;
  if (!call) throw new Error("getGenerativeModel was not called");
  return call[1] as { mode: string; inCloudParams?: { model: string; systemInstruction?: string } };
}

beforeEach(() => {
  sdk.config = {};
  sdk.generateContent.mockReset();
  sdk.getGenerativeModel.mockReset();
  sdk.getGenerativeModel.mockImplementation(() => ({ generateContent: sdk.generateContent }));
  sdk.getAI.mockClear();
  sdk.initAppCheck.mockClear();
  setOnline(true);
});

afterEach(() => {
  setOnline(true);
});

describe("cloudModelName()", () => {
  it.each([
    ["", "gemini-3.5-flash-lite"],
    ["   ", "gemini-3.5-flash-lite"],
    ["gemini-2.5-flash", "gemini-3.5-flash-lite"],
    ["gemini-2.0-flash-lite", "gemini-3.5-flash-lite"],
    ["gemini-1.5-pro", "gemini-3.5-flash-lite"],
    ["GEMINI-2.5-PRO", "gemini-3.5-flash-lite"],
    ["gemini-3.5-flash", "gemini-3.5-flash"],
    ["gemini-3.5-flash-lite", "gemini-3.5-flash-lite"],
  ])("Remote Config %j -> %s", async (value, expected) => {
    const ai = await load({ configured: false, cloud: false });
    sdk.config = { cloud_model: value };
    expect(ai.cloudModelName()).toBe(expected);
    expect(ai.FALLBACK_CLOUD_MODEL).toBe("gemini-3.5-flash-lite");
  });
});

describe("generate() routing", () => {
  it("uses the task modes from the spec", async () => {
    const ai = await load({ configured: false, cloud: false });
    expect(ai.TASK_MODE).toEqual({
      status_extract: InferenceMode.PREFER_ON_DEVICE,
      guide_answer: InferenceMode.PREFER_ON_DEVICE,
      guide_explain: InferenceMode.PREFER_IN_CLOUD,
      triage: InferenceMode.PREFER_ON_DEVICE,
      digest: InferenceMode.PREFER_IN_CLOUD,
      translate: InferenceMode.PREFER_IN_CLOUD,
    });
  });

  it("returns 'none' / no-ai when neither device nor cloud is available", async () => {
    const ai = await load({ configured: true, cloud: false });
    installLanguageModel("unavailable");
    const res = await ai.generate("guide_answer", "q");
    expect(res).toMatchObject({ source: "none", text: "", error: { kind: "no-ai" } });
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it("returns cloud-unavailable for ONLY_IN_CLOUD when the cloud cannot be reached", async () => {
    const ai = await load({ configured: true, cloud: true });
    setOnline(false);
    installLanguageModel("available");
    const res = await ai.generate("triage", "x", { mode: InferenceMode.ONLY_IN_CLOUD });
    expect(res.source).toBe("none");
    expect(res.error?.kind).toBe("cloud-unavailable");
  });

  it("offline with Firebase configured: goes through AI Logic with ONLY_ON_DEVICE", async () => {
    const ai = await load({ configured: true, cloud: true });
    setOnline(false);
    const { create } = installLanguageModel("available");
    sdkReply('{"state":"S","needs":[]}', InferenceSource.ON_DEVICE);
    const res = await ai.generate("status_extract", { system: "SYS", user: "USER" }, { schema: { type: "object", properties: {} } });
    expect(res).toEqual({ text: '{"state":"S","needs":[]}', source: "on-device" });
    expect(lastParams().mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    expect(sdk.generateContent.mock.calls[0]?.[0]).toBe("USER");
    expect(create).not.toHaveBeenCalled(); // raw Prompt API untouched
    expect(sdk.initAppCheck).toHaveBeenCalled(); // App Check before the first AI Logic call
  });

  it("falls back to the raw Chrome Prompt API when the SDK on-device path throws", async () => {
    const ai = await load({ configured: true, cloud: false });
    const { create, session } = installLanguageModel("available", "raw-reply");
    sdk.generateContent.mockRejectedValue(new AIError("unsupported" as never, "on-device not supported"));
    const res = await ai.generate("triage", { system: "SYS", user: "USER" }, { mode: InferenceMode.ONLY_ON_DEVICE });
    expect(res).toEqual({ text: "raw-reply", source: "on-device" });
    expect(lastParams().mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    expect(create).toHaveBeenCalledTimes(1);
    expect(session.destroy).toHaveBeenCalled();
  });

  it("without Firebase config: talks to Gemini Nano directly with the system prompt and a JSON constraint", async () => {
    const ai = await load({ configured: false, cloud: false });
    const { create, session } = installLanguageModel("available", '{"ok":true}');
    const res = await ai.generate(
      "status_extract",
      { system: "SYSTEM RULES", user: "USER DATA" },
      { schema: { type: "object", properties: { a: { type: "string", nullable: true } }, required: ["a"] } },
    );
    expect(res).toEqual({ text: '{"ok":true}', source: "on-device" });
    expect(sdk.getGenerativeModel).not.toHaveBeenCalled();
    const createOpts = create.mock.calls[0]?.[0] as { initialPrompts: Array<{ role: string; content: Array<{ value: string }> }> };
    expect(createOpts.initialPrompts[0]?.role).toBe("system");
    expect(createOpts.initialPrompts[0]?.content[0]?.value).toBe("SYSTEM RULES");
    const [input, promptOpts] = session.prompt.mock.calls[0] as [string, { responseConstraint: Record<string, unknown> }];
    expect(input).toBe("USER DATA");
    expect(promptOpts.responseConstraint).toEqual({
      type: "object",
      properties: { a: { anyOf: [{ type: "string" }, { type: "null" }] } },
      required: ["a"],
      additionalProperties: false,
    });
    expect(session.destroy).toHaveBeenCalled();
  });

  it("online with cloud and device ready: keeps the task's hybrid mode", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("available");
    sdkReply("answer", InferenceSource.ON_DEVICE);
    expect((await ai.generate("guide_answer", "q")).source).toBe("on-device");
    expect(lastParams().mode).toBe(InferenceMode.PREFER_ON_DEVICE);

    sdkReply("digest", InferenceSource.IN_CLOUD);
    expect((await ai.generate("digest", "q")).source).toBe("cloud");
    expect(lastParams().mode).toBe(InferenceMode.PREFER_IN_CLOUD);
  });

  it("online without an on-device model: ONLY_IN_CLOUD with the guarded model name", async () => {
    const ai = await load({ configured: true, cloud: true });
    sdk.config = { cloud_model: "gemini-2.5-flash" };
    installLanguageModel("unavailable");
    sdkReply("cloud text"); // no inferenceSource reported -> derived from mode
    const res = await ai.generate("status_extract", { system: "SYS", user: "U" });
    expect(res).toEqual({ text: "cloud text", source: "cloud" });
    const p = lastParams();
    expect(p.mode).toBe(InferenceMode.ONLY_IN_CLOUD);
    expect(p.inCloudParams?.model).toBe("gemini-3.5-flash-lite");
    expect(p.inCloudParams?.systemInstruction).toBe("SYS");
  });

  it("ONLY_ON_DEVICE never uses the cloud even when it is available", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("unavailable");
    const res = await ai.generate("triage", "x", { mode: InferenceMode.ONLY_ON_DEVICE });
    expect(res.source).toBe("none");
    expect(res.error?.kind).toBe("no-ai");
    expect(sdk.generateContent).not.toHaveBeenCalled();
  });

  it("retries on-device once when the cloud call fails with a fetch error", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("available", "device after cloud failure");
    sdk.generateContent.mockRejectedValue(new AIError("fetch-error" as never, "network down"));
    const res = await ai.generate("guide_answer", "q");
    expect(res).toEqual({ text: "device after cloud failure", source: "on-device" });
  });

  it("an empty model response is reported as blocked", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("unavailable");
    sdkReply("");
    const res = await ai.generate("digest", "q");
    expect(res.text).toBe("");
    expect(res.error?.kind).toBe("blocked");
  });

  it("times out instead of hanging and never throws", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("unavailable");
    sdk.generateContent.mockImplementation(() => new Promise(() => {}));
    const res = await ai.generate("digest", "q", { timeoutMs: 20 });
    expect(res.source).toBe("none");
    expect(res.error?.kind).toBe("timeout");
  });

  it("honours an outer abort signal", async () => {
    const ai = await load({ configured: true, cloud: true });
    installLanguageModel("unavailable");
    sdk.generateContent.mockImplementation(() => new Promise(() => {}));
    const ctrl = new AbortController();
    const p = ai.generate("digest", "q", { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(new DOMException("Aborted", "AbortError")), 5);
    const res = await p;
    expect(res.source).toBe("none");
    expect(res.error?.kind).toBe("aborted");
  });
});

describe("parseJsonOutput / toJsonSchema", () => {
  it("parses fenced JSON and JSON after prose, returns null otherwise", async () => {
    const ai = await load({ configured: false, cloud: false });
    expect(ai.parseJsonOutput('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(ai.parseJsonOutput('Here you go: {"a":[1,2]} thanks')).toEqual({ a: [1, 2] });
    expect(ai.parseJsonOutput("no json here")).toBeNull();
  });

  it("converts nullable and nested items and closes objects", async () => {
    const ai = await load({ configured: false, cloud: false });
    expect(
      ai.toJsonSchema({ type: "array", items: { type: "object", properties: { n: { type: "integer", nullable: true } } } }),
    ).toEqual({
      type: "array",
      items: {
        type: "object",
        properties: { n: { anyOf: [{ type: "integer" }, { type: "null" }] } },
        additionalProperties: false,
      },
    });
  });
});
