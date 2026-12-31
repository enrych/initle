// Solo practice: random initials, a clock the player picked, and nothing kept. The game itself is a signed token the
// browser holds (game-token.ts), so every use case here starts by reading it back.
import { type EntryResult, type LettersRange, NO_INITIALS_YET, type SoloEndRequest, type SoloEntryRequest, type SoloGame, type SoloReportRequest, type SoloReveal, type SoloRevealRequest, type SoloStartRequest, phaseClock } from "@initle/core";
import { TOO_LATE, answerEntry } from "../names/entry-answer";
import { checkEntry } from "../names/entry-check";
import { type EntryPlace, soloGame } from "../names/entry-receipt";
import { reportEntry, requireGameOver } from "../names/entry-reports";
import { famousMissed } from "../names/famous-missed";
import { drawInitials } from "../names/initials-draw";
import { refuseLetters } from "../names/offered-letters";
import { type BackgroundWork, warmTypoCandidates } from "../names/typo-candidates";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type StartedGame, readGame, signGame } from "./game-token";

type SoloEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/**
 * A new game of the length picked, asked for at `receivedAt`, on initials drawn at random from the playable ones with
 * as many letters as picked; their spellings are warmed on `background` for its misses.
 */
export async function startSoloGame(env: SoloEnv, background: BackgroundWork, request: SoloStartRequest, receivedAt: number): Promise<SoloGame> {
  const secret = requireSoloSecret(env);
  await requireOfferedLetters(env.DB, request.letters);
  const initials = await drawGameInitials(env.DB, request.letters, receivedAt);
  warmTypoCandidates(env.DB, initials, background);
  // The clock starts once the initials are drawn, as the Daily's once it is read: the server's reads aren't the player's time.
  const startedAt = Date.now();
  const game: StartedGame = { id: crypto.randomUUID(), initials, startedAt, endsAt: phaseClock(timeScale(env)).after(startedAt, request.durationMs) };
  return answeredGame(await signGame(secret, game), game);
}

/** What became of one entry, received at `receivedAt`: it is checked only while the game's clock runs. */
export async function checkSoloEntry(env: SoloEnv, background: BackgroundWork, request: SoloEntryRequest, receivedAt: number): Promise<EntryResult> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  if (receivedAt >= game.endsAt) return TOO_LATE;
  const entry = { ...placeOf(game), text: request.text };
  const check = await checkEntry(env.DB, entry, background);
  // The browser keeps the game, so a name is new to it when the browser doesn't list it as found.
  return answerEntry(secret, entry, check, async ({ entityId }) => (request.foundEntityIds.includes(entityId) ? "already-found" : "counted"));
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

/** A 503 while no initials are playable; a 400 for letters past those offered. */
async function requireOfferedLetters(db: D1Database, letters: LettersRange): Promise<void> {
  const refusal = await refuseLetters(db, letters);
  if (refusal) throw new HttpError(refusal.reason === "none-playable" ? 503 : 400, refusal.message);
}

/** One set of playable initials of `letters`, or a 503 while there are none to play. */
async function drawGameInitials(db: D1Database, letters: LettersRange, now: number): Promise<string> {
  const draw = await drawInitials(db, 1, letters, now);
  if (draw.result === "not-ready") throw new HttpError(503, NO_INITIALS_YET);
  return draw.initials[0]!;
}
