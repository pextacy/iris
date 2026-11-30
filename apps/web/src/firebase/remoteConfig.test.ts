/**
 * Remote Config offline behaviour: the last activated values (stored by the SDK in IndexedDB) are loaded at
 * start-up, so tuned thresholds and prompt templates keep applying without a connection.
 */
import { describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ activated: false, initialized: null as null | (() => void) }));

vi.mock("firebase/remote-config", () => {
  const remote: Record<string, string> = { retrieval_threshold: "2.5", prompt_digest: '{"id":"digest"}' };
  return {
    getRemoteConfig: () => ({ settings: {}, defaultConfig: {} }),
    ensureInitialized: () =>
      new Promise<void>((resolve) => {
        store.initialized = () => {
          store.activated = true;
          resolve();
        };
      }),
    fetchAndActivate: vi.fn(async () => true),
    getValue: (_rc: unknown, key: string) => {
      const has = store.activated && key in remote;
      return {
        getSource: () => (has ? "remote" : "default"),
        asString: () => (has ? remote[key]! : ""),
        asNumber: () => (has ? Number(remote[key]) : Number.NaN),
        asBoolean: () => true,
      };
    },
  };
});

import { getConfig, getRemoteString, initRemoteConfig, RC_DEFAULTS, subscribeConfig } from "./remoteConfig.ts";

describe("initRemoteConfig", () => {
  it("applies the last activated values once the SDK has loaded them, without fetching", async () => {
    const onChange = vi.fn();
    subscribeConfig(onChange);
    initRemoteConfig({} as never);
    expect(getConfig().retrieval_threshold).toBe(RC_DEFAULTS.retrieval_threshold);
    expect(getRemoteString("prompt_digest")).toBeNull();

    store.initialized?.();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(getConfig().retrieval_threshold).toBe(2.5);
    expect(getRemoteString("prompt_digest")).toBe('{"id":"digest"}');
  });
});
