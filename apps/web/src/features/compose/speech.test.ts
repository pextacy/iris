/**
 * Voice input hook: a restarted session must stay "listening" even though the aborted earlier session reports
 * its end asynchronously (Web Speech API fires `end` after `abort()`).
 */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useSpeechInput } from "./speech.ts";

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onend: (() => void) | null = null;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(): void {}
  stop(): void {
    queueMicrotask(() => this.onend?.());
  }
  abort(): void {
    queueMicrotask(() => this.onend?.());
  }
}

describe("useSpeechInput", () => {
  it("keeps listening after a restart when the old session ends late", async () => {
    FakeRecognition.instances = [];
    vi.stubGlobal("SpeechRecognition", FakeRecognition);
    const { result } = renderHook(() => useSpeechInput("tr", () => {}));
    expect(result.current.supported).toBe(true);

    act(() => result.current.start());
    expect(result.current.listening).toBe(true);
    // Start again: the first session is aborted and its `end` arrives after the new one started.
    await act(async () => {
      result.current.start();
      await Promise.resolve();
    });
    expect(FakeRecognition.instances).toHaveLength(2);
    expect(result.current.listening).toBe(true);

    await act(async () => {
      result.current.stop();
      await Promise.resolve();
    });
    expect(result.current.listening).toBe(false);
  });
});
