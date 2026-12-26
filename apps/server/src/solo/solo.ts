// Solo practice: random initials, a clock the player picked, and nothing kept. The game itself is a signed token the
// browser holds (game-token.ts), so every use case here starts by reading it back.
import { type EntryResult, type NameId, type RoundLengthMs, type SoloEntryRequest, type SoloGame, type SoloReportRequest, type SoloReveal, type SoloRevealRequest, phaseClock } from "@initle/core";
import { type EntryCheck, checkEntry } from "../names/entry-check";
import { famousMissed } from "../names/famous-missed";
import { drawInitials } from "../names/initials-draw";
import { recordCheckedEntry, recordReport } from "../names/review-queue";
import { HttpError } from "../platform/errors";
import { logFailure } from "../platform/log";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type StartedGame, readGame, signGame } from "./game-token";

type SoloEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/** How many famous names a reveal lists. */
const MISSED_NAMES_SHOWN = 10;
const TOO_LATE: EntryResult = { result: "too-late" };

/** A new game of `durationMs`, on initials drawn at random from the playable ones. */
export async function startSoloGame(env: SoloEnv, durationMs: RoundLengthMs): Promise<SoloGame> {
  const secret = requireSoloSecret(env);
  const initials = await drawGameInitials(env.DB);
  // The clock starts once the initials are drawn: the draw's own time isn't taken from the player's.
  const startedAt = Date.now();
  const game: StartedGame = { initials, startedAt, endsAt: phaseClock(timeScale(env)).after(startedAt, durationMs) };
  const token = await signGame(secret, game);
  return { token, ...game };
}

/**
 * What became of one entry, received at `receivedAt`: it counts only while the game's clock runs. An entry that
 * was corrected or not counted goes to the review queue after the answer, so the queue never slows the game.
 */
export async function checkSoloEntry(env: SoloEnv, ctx: ExecutionContext, request: SoloEntryRequest, receivedAt: number): Promise<EntryResult> {
  const game = await readGame(requireSoloSecret(env), request.token);
  if (receivedAt >= game.endsAt) return TOO_LATE;
  const entry = { initials: game.initials, text: request.text };
  const check = await checkEntry(env.DB, entry.initials, entry.text);
  ctx.waitUntil(recordCheckedEntry(env.DB, entry, check, receivedAt).catch((e: unknown) => logFailure("Queueing a Solo entry for review failed", e)));
  return buildEntryResult(check, request.foundNameIds);
}

/** The famous names the player missed, once the game is over: never earlier, when they could still be typed. */
export async function revealSoloGame(env: SoloEnv, request: SoloRevealRequest, now: number): Promise<SoloReveal> {
  const game = await readEndedGame(env, request.token, now);
  const missed = await famousMissed(env.DB, game.initials, request.foundNameIds, MISSED_NAMES_SHOWN);
  return { missed };
}

/** A report from the reveal goes to the review queue, under the game's own initials. */
export async function reportSoloEntry(env: SoloEnv, request: SoloReportRequest, now: number): Promise<void> {
  const game = await readEndedGame(env, request.token, now);
  await recordReport(env.DB, request.kind, { initials: game.initials, text: request.text }, now);
}

const requireSoloSecret = (env: SoloEnv) => requireSigningSecret(env, "Solo");

/** One set of playable initials, or a 503 while there are none to play (the names aren't imported, or their playable initials aren't built). */
async function drawGameInitials(db: D1Database): Promise<string> {
  const draw = await drawInitials(db, 1);
  const initials = draw.result === "drawn" ? draw.initials[0] : undefined;
  if (initials === undefined) throw new HttpError(503, "Initle has no initials to play yet. Try again in a little while.");
  return initials;
}

/** A thing counts once: a name the player already has is not credited again. */
function buildEntryResult(check: EntryCheck, foundNameIds: readonly NameId[]): EntryResult {
  if (check.result === "correction") return { result: "correction", name: check.name };
  if (check.result === "accepted" && foundNameIds.includes(check.nameId)) return { ...check, result: "already-found" };
  return check;
}

async function readEndedGame(env: SoloEnv, token: string, now: number): Promise<StartedGame> {
  const game = await readGame(requireSoloSecret(env), token);
  if (now < game.endsAt) throw new HttpError(409, "That game is still being played.");
  return game;
}
