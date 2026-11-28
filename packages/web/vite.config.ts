import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };

// The version and commit shown in the Account sheet. Vite hands VITE_* variables to the app as
// import.meta.env, so tests (which don't load this file) simply see neither and show "dev".
process.env.VITE_APP_VERSION = pkg.version;
process.env.VITE_BUILD_SHA = buildSha();

/** The deployed commit in CI, the checked-out one locally, or "dev" when git isn't around. */
function buildSha(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "dev";
  }
}

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the app from https://dougflip.github.io/quickshop/.
  base: command === "build" ? "/quickshop/" : "/",
  plugins: [
    react(),
    VitePWA({
      // A plain registration script: a new version is downloaded in the background and takes
      // over the next time the app opens, never by reloading mid-trip.
      injectRegister: "script",
      registerType: "autoUpdate",
      includeAssets: ["favicon.ico", "apple-touch-icon-180x180.png", "icon.svg"],
      manifest: {
        name: "QuickShop",
        short_name: "QuickShop",
        description: "One list for the household.",
        theme_color: "#17803d",
        background_color: "#ffffff",
        display: "standalone",
        orientation: "portrait",
        start_url: ".",
        scope: ".",
        icons: [
          { src: "pwa-64x64.png", sizes: "64x64", type: "image/png" },
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png" },
          {
            src: "maskable-icon-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // The whole app is saved on the phone, so it opens with no connection. Data is not
        // cached here: the engine keeps its own copy, and Supabase requests always go live.
        globPatterns: ["**/*.{js,css,html,svg,png,ico,woff2}"],
        navigateFallback: "index.html",
        cleanupOutdatedCaches: true,
      },
    }),
  ],
}));
