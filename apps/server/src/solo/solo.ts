// Solo practice: random initials, a clock the player picked, and nothing kept. The game itself is a signed token the
// browser holds (game-token.ts), so every use case here starts by reading it back.
import { type EntryResult, type DifficultyLevel, type NewSoloGame, RETIRED_STUCK_HINT, type SoloEndRequest, type SoloEntryRequest, type SoloGame, type SoloReportRequest, type SoloReveal, type SoloRevealRequest, type SoloStartRequest, phaseClock } from "@initle/core";
import { database } from "@initle/db/d1";
import { TOO_LATE, answerEntry } from "../names/entry-answer";
import { checkEntry } from "../names/entry-check";
import { type EntryPlace, soloGame } from "../names/entry-receipt";
import { reportEntry, requireGameOver } from "../names/entry-reports";
import { countFindLater } from "../names/alias-finds";
import { famousMissed } from "../names/famous-missed";
import { NOT_DRAWN_MESSAGES, drawInitials } from "../names/initials-draw";
import { type BackgroundWork, warmTypoCandidates } from "../names/typo-candidates";
import { loadStuckHintShownWithMsLeft } from "../names/stuck-hint";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type StartedGame, readGame, signGame } from "./game-token";

type SoloEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/**
 * A new game of the length picked, asked for at `receivedAt`, on initials drawn at random from the playable ones at
 * the levels picked, with when its stuck hint is due; their spellings are warmed on `background` for its misses.
 */
export async function startSoloGame(env: SoloEnv, background: BackgroundWork, request: SoloStartRequest, receivedAt: number): Promise<NewSoloGame> {
  const secret = requireSoloSecret(env);
  const initials = await drawGameInitials(env.DB, request.levels, receivedAt);
  warmTypoCandidates(env.DB, initials, background);
  const clock = phaseClock(timeScale(env));
  const stuckHintShownWithMsLeft = await loadStuckHintShownWithMsLeft(database(env.DB), clock.length(request.durationMs), clock);
  // The clock starts once the initials are drawn, as the Daily's once it is read: the server's reads aren't the player's time.
  const startedAt = Date.now();
  const game: StartedGame = { id: crypto.randomUUID(), initials, startedAt, endsAt: clock.after(startedAt, request.durationMs) };
  return { ...answeredGame(await signGame(secret, game), game), stuckHintShownWithMsLeft, ...RETIRED_STUCK_HINT };
}

/** What became of one entry, received at `receivedAt`: it is checked only while the game's clock runs. */
export async function checkSoloEntry(env: SoloEnv, background: BackgroundWork, request: SoloEntryRequest, receivedAt: number): Promise<EntryResult> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  if (receivedAt >= game.endsAt) return TOO_LATE;
  const entry = { ...placeOf(game), text: request.text };
  const check = await checkEntry(env.DB, entry, background);
  return answerEntry(secret, entry, check, async ({ entityId, aliasId }) => {
    // The browser keeps the game, so a name is new to it when the browser doesn't list it as found.
    if (request.foundEntityIds.includes(entityId)) return "already-found";
    countFindLater(env.DB, aliasId, background);
    return "counted";
  });
}

/**
 * The game ended at `receivedAt`, when the player ends it early: signed again with its clock stopped then. The token
 * the game started with still counts entries until its own end; nothing of a Solo game is kept, so a player who plays
 * on with it after seeing the reveal fools only their own screen.
 */
export async function endSoloGame(env: SoloEnv, request: SoloEndRequest, receivedAt: number): Promise<SoloGame> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  const ended: StartedGame = { ...game, endsAt: Math.min(game.endsAt, receivedAt) };
  return answeredGame(ended.endsAt === game.endsAt ? request.token : await signGame(secret, ended), ended);
}

/** The famous names the player missed, once the game is over: never earlier, when they could still be typed. */
export async function revealSoloGame(env: SoloEnv, request: SoloRevealRequest, now: number): Promise<SoloReveal> {
  const game = await readGame(requireSoloSecret(env), request.token);
  requireGameOver(game.endsAt, now);
  const missed = await famousMissed(env.DB, placeOf(game), request.foundEntityIds);
  return { missed };
}

/** A report from the reveal goes to the review queue: the entry its receipt names, made in this game. */
export async function reportSoloEntry(env: SoloEnv, request: SoloReportRequest, now: number): Promise<void> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  await reportEntry(env.DB, secret, { receipt: request.receipt, place: placeOf(game), endsAt: game.endsAt }, now);
}

/** A game as the browser is answered it: `token`, signed for `game`, and what it shows of the game. */
const answeredGame = (token: string, game: StartedGame): SoloGame => ({ token, initials: game.initials, startedAt: game.startedAt, endsAt: game.endsAt });

const requireSoloSecret = (env: SoloEnv) => requireSigningSecret(env, "PROGRESS_SECRET", "Solo");

const placeOf = (game: StartedGame): EntryPlace => ({ game: soloGame(game.id), initials: game.initials });

/** One set of playable initials at `levels`: a 503 while none is playable at any level, a 400 while none is at these. */
async function drawGameInitials(db: D1Database, levels: readonly DifficultyLevel[], now: number): Promise<string> {
  const draw = await drawInitials(db, 1, levels, now);
  if (draw.result !== "drawn") throw new HttpError(draw.result === "not-ready" ? 503 : 400, NOT_DRAWN_MESSAGES[draw.result]);
  return draw.initials[0]!;
}
