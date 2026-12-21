// Read-your-writes with D1 read replicas: the API answers with a bookmark (the database position its session saw) and
// this page sends the newest one back, so a read never comes from a replica older than its own last write.
// Kept per tab (sessionStorage), so a reload keeps it.

export const BOOKMARK_HEADER = "x-d1-bookmark";
const BOOKMARK_KEY = "initle.d1-bookmark";

let bookmark: string | null = readSavedBookmark();

function readSavedBookmark(): string | null {
  try {
    return sessionStorage.getItem(BOOKMARK_KEY);
  } catch {
    // Storage blocked: kept in memory only.
    return null;
  }
}

export const currentBookmark = () => bookmark;

/** Keeps `next` if it is newer than the one held (bookmarks sort by database position). */
export function rememberBookmark(next: string | null) {
  if (!next || (bookmark && next <= bookmark)) return;
  bookmark = next;
  try {
    sessionStorage.setItem(BOOKMARK_KEY, next);
  } catch {
    // Storage blocked: kept in memory only.
  }
}
