// Read-your-writes with D1 read replicas (#94): the API answers with a bookmark (the database position its session
// saw) and this page sends the latest one back, so a read never comes from a replica older than its own last write.
// Kept per tab (sessionStorage), so a reload keeps it.
const HEADER = "x-d1-bookmark";
const KEY = "initle.d1-bookmark";

let bookmark: string | null = null;
try {
  bookmark = sessionStorage.getItem(KEY);
} catch {
  // Storage blocked: in memory only.
}

/** `fetch` for /api: sends the bookmark and keeps the newest one the response brings (bookmarks sort by position). */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (bookmark) headers.set(HEADER, bookmark);
  const res = await fetch(path, { ...init, headers });
  const next = res.headers.get(HEADER);
  if (next && (!bookmark || next > bookmark)) {
    bookmark = next;
    try {
      sessionStorage.setItem(KEY, next);
    } catch {
      // In memory only.
    }
  }
  return res;
}
