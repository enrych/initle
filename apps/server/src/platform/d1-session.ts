import { BOOKMARK_HEADER } from "@initle/core";
import { createMiddleware } from "hono/factory";

/** Carries a D1 bookmark both ways: the page sends the last one it got, so its reads see its own writes. */
const BOOKMARK_RE = /^[0-9a-f-]{1,128}$/i;
const READ_METHODS = new Set(["GET", "HEAD"]);

/**
 * Every /api request runs in one D1 session (read replication). A GET may read from the nearest replica, but never
 * one older than the bookmark the page sent (its own last write); any other method, and a GET on a path in
 * `primaryOnly` (one that writes and arrives without a bookmark), starts on the primary. A write inside a GET's
 * session still goes to the primary. The response carries the session's bookmark.
 */
export const d1Session = (primaryOnly: RegExp) =>
  createMiddleware<{ Bindings: Env }>(async (c, next) => {
    const sent = c.req.header(BOOKMARK_HEADER);
    const mayUseReplica = READ_METHODS.has(c.req.method) && !primaryOnly.test(c.req.path);
    const session = c.env.DB.withSession(mayUseReplica ? (sent && BOOKMARK_RE.test(sent) ? sent : "first-unconstrained") : "first-primary");
    // Only prepare and batch are used on c.env.DB, and a session has both.
    c.env = { ...c.env, DB: session as unknown as D1Database };
    await next();
    const bookmark = session.getBookmark();
    if (!bookmark) return;
    try {
      c.res.headers.set(BOOKMARK_HEADER, bookmark);
    } catch {
      // An immutable response (a redirect made elsewhere): copy it to add the header.
      c.res = new Response(c.res.body, c.res);
      c.res.headers.set(BOOKMARK_HEADER, bookmark);
    }
  });
