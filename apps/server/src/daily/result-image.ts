// A shared Daily result's link preview image. Drawing one takes the Worker's CPU, and a link pasted in a busy chat is
// fetched by every app that previews it, so each result is drawn once and kept in the Cache API by its path: a
// result is fixed once its game is over.
import { HOUR_MS, dailyResultImagePath } from "@initle/core";
import { HttpError } from "../platform/errors";
import { logWarning } from "../platform/log";
import { svgToPng } from "../platform/svg-to-png";
import { findPlayerByFriendCode } from "../players/player-repo";
import { loadSharedResult } from "./daily";
import { RESULT_IMAGE_FONTS, buildResultImageSvg } from "./result-image-svg";

type ResultImageEnv = Pick<Env, "DB" | "TEST_TIME_SCALE">;

/** A shared result: the Daily's number and the friend code of the player whose result it is. */
export type SharedResultLink = { day: number; code: string };

/** How long the cache, and any app that fetched the image, keeps it. */
const RESULT_IMAGE_MAX_AGE_SECONDS = (7 * 24 * HOUR_MS) / 1000;

/** The result's preview image as a PNG response, drawn on `origin`'s site at `now` unless cached: a 404 until the game is over. */
export async function loadResultImage(env: ResultImageEnv, ctx: ExecutionContext, link: SharedResultLink, origin: string, now: number): Promise<Response> {
  const cacheKey = new Request(`${origin}${dailyResultImagePath(link.day, link.code)}`);
  const cached = await findCachedImage(cacheKey);
  if (cached) return cached;
  const result = await loadSharedResult(env, { playerId: await requirePlayerId(env.DB, link.code), day: link.day }, now);
  const png = await svgToPng(buildResultImageSvg(result, new URL(origin).host), RESULT_IMAGE_FONTS);
  const response = new Response(png, { headers: { "content-type": "image/png", "cache-control": `public, max-age=${RESULT_IMAGE_MAX_AGE_SECONDS}` } });
  ctx.waitUntil(cacheImage(cacheKey, response.clone()));
  return response;
}

/** A cache that fails is a miss: the image is drawn again. */
async function findCachedImage(cacheKey: Request): Promise<Response | undefined> {
  try {
    return await caches.default.match(cacheKey);
  } catch (e) {
    logWarning("Result image cache read failed", e);
    return undefined;
  }
}

async function requirePlayerId(db: D1Database, code: string): Promise<number> {
  const player = await findPlayerByFriendCode(db, code);
  if (!player) throw new HttpError(404, "No player with that code.");
  return player.id;
}

async function cacheImage(cacheKey: Request, response: Response): Promise<void> {
  try {
    await caches.default.put(cacheKey, response);
  } catch (e) {
    logWarning("Result image cache write failed", e);
  }
}
