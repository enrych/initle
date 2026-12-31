// JSON Web Tokens signed with HMAC-SHA-256 (HS256, RFC 7519): a standard, readable format for what the server signs
// and hands out to be sent back. Only HS256 is ever read, so a token can't pick a weaker algorithm for itself.
import { b64url, fromB64url, fromUtf8, utf8 } from "./bytes";
import { hmacSign, hmacVerify } from "./crypto";

const HEADER = b64url(utf8(JSON.stringify({ alg: "HS256", typ: "JWT" })));

/** `claims` as a JWT signed with `secret`. */
export async function signJwt(secret: string, claims: object): Promise<string> {
  const signed = `${HEADER}.${b64url(utf8(JSON.stringify(claims)))}`;
  return `${signed}.${b64url(await hmacSign(secret, utf8(signed)))}`;
}

/** The claims of `token` if `secret` signed it as signJwt does; undefined if it's malformed, forged or edited. */
export async function readJwt(secret: string, token: string): Promise<unknown> {
  const [header, claims, mac, extra] = token.split(".");
  if (header !== HEADER || !claims || !mac || extra !== undefined) return undefined;
  try {
    if (!(await hmacVerify(secret, fromB64url(mac), utf8(`${header}.${claims}`)))) return undefined;
    return JSON.parse(fromUtf8(fromB64url(claims)));
  } catch {
    return undefined;
  }
}
