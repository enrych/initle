import type { ZodType } from "zod";
import { HttpError } from "./errors";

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

/** What a 400 says: per field that failed (its first path segment), else `other`. */
export type InvalidMessages = { other: string; fields?: Record<string, string> };

/** A 400 for a body with no field a person could fix: one a page never sends. */
export const BAD_REQUEST: InvalidMessages = { other: "Bad request." };

/** The body in its schema's typed, normalised shape, or a 400 with the message for what failed. */
export function parseBody<T>(schema: ZodType<T>, body: unknown, messages: InvalidMessages): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path[0];
  throw new HttpError(400, (typeof field === "string" && messages.fields?.[field]) || messages.other);
}

/** A request's JSON body that may be absent: no body is an empty object. */
export const readOptionalJson = async (req: Request): Promise<unknown> => (await readJson(req)) ?? {};
