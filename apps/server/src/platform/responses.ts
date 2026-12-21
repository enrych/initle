import type { Context } from "hono";

export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const error = (status: number, message: string, headers: Record<string, string> = {}) => json({ error: message }, status, headers);

export const notFound = () => error(404, "Not found");

/** The Worker's ExecutionContext (Hono types its own, narrower one). */
export const ctxOf = (c: Pick<Context, "executionCtx">) => c.executionCtx as ExecutionContext;
