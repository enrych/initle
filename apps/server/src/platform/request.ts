/** The request's JSON body, or null when it has none or it isn't JSON. */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

/** The caller's IP as Cloudflare saw it; "local" under wrangler dev and tests. */
export const requestIp = (req: Request): string => req.headers.get("cf-connecting-ip") ?? "local";
