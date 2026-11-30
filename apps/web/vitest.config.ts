/**
 * Vitest config for the web app (component / integration tests under src/**\/*.test.tsx).
 * Separate from vite.config.ts so tests never load the PWA plugin or the service-worker boot script.
 * No Firebase credentials or network: tests mock src/firebase/ai.ts, and config/firebase.json keeps its
 * REPLACE_ME placeholders, so the real Firebase layer stays in offline mode.
 */
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

/** vite-plugin-pwa's virtual module is not available without the plugin; tests get a no-op registerSW. */
function pwaVirtualStub(): Plugin {
  const id = "virtual:pwa-register";
  const resolved = "\0" + id;
  return {
    name: "iris-test-pwa-stub",
    resolveId: (source) => (source === id ? resolved : null),
    load: (source) =>
      source === resolved ? "export function registerSW() { return async () => {}; }" : null,
  };
}

export default defineConfig({
  plugins: [react(), pwaVirtualStub()],
  resolve: {
    alias: {
      "@guides": `${repoRoot}guides`,
      "@spec": `${repoRoot}spec`,
      "@config": `${repoRoot}config`,
      "@iris/core": `${repoRoot}packages/core/src/index.ts`,
    },
  },
  test: {
    root: fileURLToPath(new URL(".", import.meta.url)),
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    css: false,
    restoreMocks: true,
    testTimeout: 20_000,
  },
});
