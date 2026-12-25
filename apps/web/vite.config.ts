import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Plugin, defineConfig } from "vite";

const server = process.env.INITLE_SERVER ?? "http://localhost:8787";

/** The commit this build is made from: the app version feedback reports (shared/build/app-version.ts). */
const APP_VERSION = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim();

/** Written into public/sw.js in place of a build id. */
const BUILD_ID_PLACEHOLDER = "__BUILD_ID__";

/**
 * Names the service worker's cache after this build (a hash of its file names), so a new build's worker installs and
 * its activation deletes the previous build's cache: only the current build's files stay cached.
 */
function serviceWorkerBuildId(): Plugin {
  let fileNames: string[] = [];
  let outDir = "dist";
  return {
    name: "initle:service-worker-build-id",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    generateBundle(_options, bundle) {
      fileNames = Object.keys(bundle).sort();
    },
    closeBundle() {
      const buildId = createHash("sha256").update(fileNames.join("\n")).digest("hex").slice(0, 12);
      const file = join(outDir, "sw.js");
      const source = readFileSync(file, "utf8");
      if (!source.includes(BUILD_ID_PLACEHOLDER)) throw new Error(`${file} has no ${BUILD_ID_PLACEHOLDER} to replace`);
      writeFileSync(file, source.replaceAll(BUILD_ID_PLACEHOLDER, buildId));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorkerBuildId()],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  server: {
    host: true,
    proxy: {
      "/api": server,
      "/parties": { target: server, ws: true },
    },
  },
  // "hidden": maps are written (for debugging a production stack) but not linked, and public/.assetsignore keeps them off the site.
  build: { target: "es2022", sourcemap: "hidden" },
});
