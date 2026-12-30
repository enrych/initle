// Solo practice: random initials, a clock the player picked, and nothing kept. The game itself is a signed token the
// browser holds (game-token.ts), so every use case here starts by reading it back.
import { type EntryResult, type RoundLengthMs, type SoloEntryRequest, type SoloGame, type SoloReportRequest, type SoloReveal, type SoloRevealRequest, phaseClock } from "@initle/core";
import { TOO_LATE, answerEntry } from "../names/entry-answer";
import { checkEntry } from "../names/entry-check";
import { type EntryPlace, soloGame } from "../names/entry-receipt";
import { reportEntry, requireGameOver } from "../names/entry-reports";
import { famousMissed } from "../names/famous-missed";
import { NO_INITIALS_YET, drawInitials } from "../names/initials-draw";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type StartedGame, readGame, signGame } from "./game-token";

type SoloEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

/** A new game of `durationMs`, asked for at `receivedAt`, on initials drawn at random from the playable ones. */
export async function startSoloGame(env: SoloEnv, durationMs: RoundLengthMs, receivedAt: number): Promise<SoloGame> {
  const secret = requireSoloSecret(env);
  const initials = await drawGameInitials(env.DB, receivedAt);
  // The clock starts once the initials are drawn, as the Daily's once it is read: the server's reads aren't the player's time.
  const startedAt = Date.now();
  const game: StartedGame = { id: crypto.randomUUID(), initials, startedAt, endsAt: phaseClock(timeScale(env)).after(startedAt, durationMs) };
  const token = await signGame(secret, game);
  return { token, initials, startedAt, endsAt: game.endsAt };
}

/** What became of one entry, received at `receivedAt`: it is checked (and queued for review) only while the game's clock runs. */
export async function checkSoloEntry(env: SoloEnv, request: SoloEntryRequest, receivedAt: number): Promise<EntryResult> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  if (receivedAt >= game.endsAt) return TOO_LATE;
  const entry = { ...placeOf(game), text: request.text };
  const check = await checkEntry(env.DB, entry, receivedAt);
  // The browser keeps the game, so a name is new to it when the browser doesn't list it as found.
  return answerEntry(secret, entry, check, async ({ nameId }) => (request.foundNameIds.includes(nameId) ? "already-found" : "counted"));
}

/** The famous names the player missed, once the game is over: never earlier, when they could still be typed. */
export async function revealSoloGame(env: SoloEnv, request: SoloRevealRequest, now: number): Promise<SoloReveal> {
  const game = await readGame(requireSoloSecret(env), request.token);
  requireGameOver(game.endsAt, now);
  const missed = await famousMissed(env.DB, game.initials, request.foundNameIds);
  return { missed };
}

/** A report from the reveal goes to the review queue: the entry its receipt names, made in this game. */
export async function reportSoloEntry(env: SoloEnv, request: SoloReportRequest, now: number): Promise<void> {
  const secret = requireSoloSecret(env);
  const game = await readGame(secret, request.token);
  await reportEntry(env.DB, secret, { receipt: request.receipt, place: placeOf(game), endsAt: game.endsAt }, now);
}

const requireSoloSecret = (env: SoloEnv) => requireSigningSecret(env, "PROGRESS_SECRET", "Solo");

const placeOf = (game: StartedGame): EntryPlace => ({ game: soloGame(game.id), initials: game.initials });

/** One set of playable initials, or a 503 while there are none to play (the names aren't imported, or their playable initials aren't built). */
async function drawGameInitials(db: D1Database, now: number): Promise<string> {
  const draw = await drawInitials(db, 1, now);
  if (draw.result === "not-ready") throw new HttpError(503, NO_INITIALS_YET);
  return draw.initials[0]!;
}
