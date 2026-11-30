/**
 * Shared test setup: unmount React trees, reset storage, and stub the browser APIs jsdom lacks.
 * No network: any accidental fetch fails loudly.
 */
import { afterEach, beforeEach, vi } from "vitest";
import { cleanup, configure } from "@testing-library/react";

// Lazy route chunks (React.lazy) are transformed on first import; on a loaded machine the first findBy* of a
// page can take longer than Testing Library's 1 s default, which made the first /compose renders flaky.
configure({ asyncUtilTimeout: 5000 });

/**
 * In-memory Web Storage. Node >= 25 ships its own global `localStorage` (without a backing file it has no
 * methods) that shadows jsdom's, so tests install a fresh, spec-shaped storage per test.
 */
class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(String(key)) ? (this.map.get(String(key)) ?? null) : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(String(key));
  }
  setItem(key: string, value: string): void {
    this.map.set(String(key), String(value));
  }
}

function installStorage(name: "localStorage" | "sessionStorage"): void {
  const storage = new MemoryStorage();
  for (const target of [globalThis, window]) {
    Object.defineProperty(target, name, { configurable: true, get: () => storage });
  }
}

beforeEach(() => {
  installStorage("localStorage");
  installStorage("sessionStorage");
  // Tests default to English UI unless they set iris.lang themselves.
  localStorage.setItem("iris.lang", "en");
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  vi.stubGlobal("fetch", () => Promise.reject(new Error("network disabled in tests")));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
