// Values the server hands the browser and only trusts back unchanged: JSON, HMAC-signed with a Worker secret.
import { b64url, concat, fromB64url, fromUtf8, utf8 } from "./bytes";
import { hmacSign, hmacVerify } from "./crypto";

/** What the MAC covers: `<purpose>\0<body>`, so one kind of signed value can never pass as another. */
const macInput = (purpose: string, body: Uint8Array<ArrayBuffer>) => concat(utf8(`${purpose}\0`), body);

/** `data` as JSON, HMAC-signed with `secret` for `purpose`: `<body>.<mac>`, both base64url. */
export async function signJson(secret: string, data: unknown, purpose: string): Promise<string> {
  const body = utf8(JSON.stringify(data));
  const mac = await hmacSign(secret, macInput(purpose, body));
  return `${b64url(body)}.${b64url(mac)}`;
}

/** What signJson signed into `token` with `secret` for `purpose`, or undefined if it's missing, malformed, forged or for another purpose. */
export async function readSignedJson(secret: string | undefined, token: unknown, purpose: string): Promise<unknown> {
  if (!secret || typeof token !== "string") return undefined;
  try {
    const [body, mac, extra] = token.split(".");
    if (!body || !mac || extra !== undefined) return undefined;
    const bytes = fromB64url(body);
    if (!(await hmacVerify(secret, fromB64url(mac), macInput(purpose, bytes)))) return undefined;
    return JSON.parse(fromUtf8(bytes));
  } catch {
    return undefined;
  }
}
