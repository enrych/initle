// A shared Daily result: the link a player shares is their friend link naming the Daily, and its preview image is
// their result of that Daily. The app builds the link; the Worker reads it back to set the preview.

/** The query parameter of a friend link that names the Daily whose result it shares: /f/ABC123?daily=61. */
export const SHARED_DAILY_PARAM = "daily";

/** A friend link's page: whoever opens it becomes the player's friend. */
export const friendInvitePath = (code: string) => `/f/${code}`;

/** A friend link that shares the player's result of Daily `day`. */
export const sharedDailyResultPath = (code: string, day: number) => `${friendInvitePath(code)}?${SHARED_DAILY_PARAM}=${day}`;

/** GET: the link preview image (PNG) of the result of Daily `day` of the player with friend code `code`. No names. */
export const dailyResultImagePath = (day: number, code: string) => `/api/daily/result-images/${day}/${code}`;
