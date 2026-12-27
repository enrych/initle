// The setup step of `pnpm dev` that keeps the Worker (:8787) from serving a stale build of the web app: it empties
// apps/web/dist, which the Worker serves as its assets, and leaves only a page that sends the browser to Vite, where
// the app is served from source. `pnpm build` replaces it with the real build.
// Usage, from apps/server: tsx scripts/point-client-to-vite.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WEB_BUILD_DIR = "../web/dist";
/** Vite's port in dev: the `dev` script of apps/web/package.json. */
const VITE_PORT = 5173;

rmSync(WEB_BUILD_DIR, { recursive: true, force: true });
mkdirSync(WEB_BUILD_DIR);
writeFileSync(join(WEB_BUILD_DIR, "index.html"), buildRedirectPage());

/** Every page the Worker serves (it answers any path with index.html) moves to the same path on Vite, same host. */
function buildRedirectPage(): string {
  return `<!doctype html>
<meta charset="utf-8">
<title>Initle dev</title>
<script>location.replace(location.protocol + "//" + location.hostname + ":${VITE_PORT}" + location.pathname + location.search + location.hash);</script>
<p>In dev the app is served by Vite on port ${VITE_PORT}.</p>
`;
}
