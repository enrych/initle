// Google's sign-in endpoints (GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL): /auth signs everyone in as one Google user, unique
// to the test; /token turns the code it is handed into that Google user's ID token, with their profile.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { listen, readBody, stop } from "./http";

export const GOOGLE_CLIENT_ID = "test-client";
export const GOOGLE_CLIENT_SECRET = "test-secret";
/** Codes the stand-in turns down, and the one whose ID token is for another app. */
export const REJECTED_CODE = "bad";
export const OTHER_APP_CODE = "wrong-aud";

/** Where Google serves profile photos from: the stand-in's photo URLs are on it, and no test loads from it (fixtures.ts). */
export const GOOGLE_PHOTO_ORIGIN = "https://lh3.googleusercontent.com";

export type GoogleStub = { user: string };
export type GoogleProfile = { email: string; name: string; picture: string };

/** The verified email, name and photo URL the stand-in gives Google user `user`: unique to them. */
export const googleProfileOf = (user: string): GoogleProfile => ({
  email: `${user}@example.com`,
  name: `Google Name ${user}`,
  picture: `${GOOGLE_PHOTO_ORIGIN}/a/${user}=s96-c`,
});

export const googleSettings = (port: number) => ({
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_AUTH_URL: `http://localhost:${port}/auth`,
  GOOGLE_TOKEN_URL: `http://localhost:${port}/token`,
});

export async function startGoogle(port: number | undefined): Promise<{ stub: GoogleStub; stop: () => Promise<void> }> {
  const user = `browser-${randomBytes(4).toString("hex")}`;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    if (url.pathname === "/auth") {
      res.writeHead(302, { location: redirectBack(url, user) }).end();
      return;
    }
    const form = new URLSearchParams((await readBody(req)).toString());
    const code = form.get("code") ?? "";
    if (url.pathname !== "/token" || form.get("client_secret") !== GOOGLE_CLIENT_SECRET || !form.get("redirect_uri") || code === REJECTED_CODE) {
      res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "invalid_grant" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id_token: idToken(code) }));
  });
  await listen(server, port, "Google");
  return { stub: { user }, stop: () => stop(server) };
}

function redirectBack(authUrl: URL, user: string) {
  const back = new URL(authUrl.searchParams.get("redirect_uri")!);
  back.search = new URLSearchParams({ code: user, state: authUrl.searchParams.get("state")! }).toString();
  return back.toString();
}

/** An unsigned ID token for Google user `code`. */
function idToken(code: string) {
  const base64url = (claims: object) => Buffer.from(JSON.stringify(claims)).toString("base64url");
  const audience = code === OTHER_APP_CODE ? "someone-else" : GOOGLE_CLIENT_ID;
  const claims = { iss: "https://accounts.google.com", aud: audience, sub: code, exp: Math.floor(Date.now() / 1000) + 600, email_verified: true, ...googleProfileOf(code) };
  return `${base64url({ alg: "none" })}.${base64url(claims)}.x`;
}
