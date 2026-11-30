import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // JSON imports of repo-level data (guide packs, prompts, Remote Config defaults, public Firebase config).
      "@guides": `${repoRoot}guides`,
      "@spec": `${repoRoot}spec`,
      "@config": `${repoRoot}config`,
    },
  },
  server: {
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules") && (id.includes("@firebase") || id.includes("/firebase/"))) return "firebase";
          if (id.includes("node_modules") && /[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "react";
          return undefined;
        },
      },
    },
  },
  plugins: [
    react(),
    // PWA boot entry: install / update / offline-ready notices (src/sw/boot.ts). Injected here so
    // it loads before React and catches `beforeinstallprompt` early, without touching main.tsx.
    {
      name: "iris-pwa-boot",
      transformIndexHtml: {
        order: "pre",
        // Returned as HTML (not as a tag descriptor) so Vite bundles it like a script written in index.html.
        handler: (html: string) =>
          html.replace("</body>", '    <script type="module" src="/src/sw/boot.ts"></script>\n  </body>'),
      },
    },
    VitePWA({
      // "prompt": a new version waits until the user taps "Update" (src/sw/boot.ts). No surprise
      // reloads that could wipe a status message being typed. First install still activates at once.
      registerType: "prompt",
      injectRegister: false, // src/pwa.ts calls registerSW()
      filename: "sw.js",
      // public/** is already matched by workbox.globPatterns; listing it again only duplicates precache entries.
      includeManifestIcons: false,
      manifest: {
        id: "/",
        name: "Iris",
        short_name: "Iris",
        description:
          "Çevrimdışı deprem haberleşmesi: durum mesajı, aile panosu, rehber. Offline-first earthquake messenger: status codes, family board, guide.",
        lang: "tr",
        dir: "ltr",
        start_url: "/compose?source=pwa",
        scope: "/",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "any",
        background_color: "#0f1720",
        theme_color: "#0f1720",
        categories: ["utilities", "social", "medical"],
        icons: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
        ],
        // Installed app shows up in the system share sheet: a forwarded SMS / chat message opens the family
        // board with the text prefilled (src/features/board/Page.tsx reads ?text=, ?title=, ?url=); the user
        // still confirms with "Add".
        share_target: {
          action: "/board",
          method: "GET",
          params: { title: "title", text: "text", url: "url" },
        },
        shortcuts: [
          {
            name: "Durum bildir / Send status",
            short_name: "Durum",
            url: "/compose?source=shortcut",
            icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Aile panosu / Family board",
            short_name: "Pano",
            url: "/board?source=shortcut",
            icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }],
          },
          {
            name: "Rehber / Guide",
            short_name: "Rehber",
            url: "/guide?source=shortcut",
            icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }],
          },
        ],
      },
      workbox: {
        // Full offline: the app shell, every lazy route chunk, the guide packs and spec JSON (bundled
        // into the JS chunks via @guides / @spec imports), icons and the manifest are all precached.
        globPatterns: ["**/*.{js,mjs,css,html,svg,png,ico,webp,woff2,json}"], // manifest.webmanifest is added by the plugin itself,
        globIgnores: ["**/*.map", "stats.html"],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: "/index.html",
        // Firebase Hosting reserved URLs (/__/auth, /__/firebase/init.json) must reach the network.
        navigateFallbackDenylist: [/^\/__\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true, // first install controls the open tab right away (offline after one visit)
        skipWaiting: false, // updates wait for the user's tap (SKIP_WAITING message)
        // No runtimeCaching: Firebase/AI calls are live data and must never be served stale by the SW.
      },
      devOptions: { enabled: false },
    }),
  ],
});
