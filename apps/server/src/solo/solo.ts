// Solo practice: random initials, a clock the player picked, and nothing kept. The game itself is a signed token the
// browser holds (game-token.ts), so every use case here starts by reading it back.
import { EntryReportKind, type EntryResult, HOUR_MS, type NameId, type RoundLengthMs, type SoloEntryRequest, type SoloGame, type SoloReportRequest, type SoloReveal, type SoloRevealRequest, phaseClock } from "@initle/core";
import { type EntryCheck, checkEntry } from "../names/entry-check";
import { famousMissed } from "../names/famous-missed";
import { drawInitials } from "../names/initials-draw";
import { type EntryPlace, readReceipt, signReceipt, soloGame } from "../names/entry-receipt";
import { recordReport } from "../names/review-queue";
import { HttpError } from "../platform/errors";
import { requireSigningSecret } from "../platform/signing-secret";
import { timeScale } from "../platform/time-scale";
import { type StartedGame, readGame, signGame } from "./game-token";

type SoloEnv = Pick<Env, "DB" | "PROGRESS_SECRET" | "TEST_TIME_SCALE">;

const TOO_LATE: EntryResult = { result: "too_late" };

/**
 * How long after a game ends its entries may still be reported: time to read the reveal. A receipt is not used up by
 * a report, so until then one account can add at most the report rate limit's budget a minute to the counts of texts
 * it really entered under initials it was served.
 */
const REPORT_WINDOW_MS = HOUR_MS;

/** Signs the receipt of an entry the game answered, for the report it may take. */
type SignReceipt = (kind: EntryReportKind) => Promise<string>;

/** A new game of `durationMs`, asked for at `receivedAt`, on initials drawn at random from the playable ones. */
export async function startSoloGame(env: SoloEnv, durationMs: RoundLengthMs, receivedAt: number): Promise<SoloGame> {
  const secret = requireSoloSecret(env);
  const initials = await drawGameInitials(env.DB, receivedAt);
  // The clock starts once the initials are drawn: the draw's own time isn't taken from the player's.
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
  const check = await checkEntry(env.DB, { initials: game.initials, text: request.text }, receivedAt);
  return buildEntryResult(check, request.foundNameIds, (kind) => signReceipt(secret, { ...placeOf(game), text: request.text, kind }));
}

/** The famous names the player missed, once the game is over: never earlier, when they could still be typed. */
export async function revealSoloGame(env: SoloEnv, request: SoloRevealRequest, now: number): Promise<SoloReveal> {
  const game = await readEndedGame(requireSoloSecret(env), request.token, now);
  const missed = await famousMissed(env.DB, game.initials, request.foundNameIds);
  return { missed };
}

/** A report from the reveal goes to the review queue: the entry its receipt names, made in this game. */
export async function reportSoloEntry(env: SoloEnv, request: SoloReportRequest, now: number): Promise<void> {
  const secret = requireSoloSecret(env);
  const game = await readReportableGame(secret, request.token, now);
  const receipt = await readReceipt(secret, request.receipt, placeOf(game));
  await recordReport(env.DB, receipt.kind, { initials: receipt.initials, text: receipt.text }, now);
}

const requireSoloSecret = (env: SoloEnv) => requireSigningSecret(env, "Solo");

const placeOf = (game: StartedGame): EntryPlace => ({ game: soloGame(game.id), initials: game.initials });

/** One set of playable initials, or a 503 while there are none to play (the names aren't imported, or their playable initials aren't built). */
async function drawGameInitials(db: D1Database, now: number): Promise<string> {
  const draw = await drawInitials(db, 1, now);
  if (draw.result === "not-ready") throw new HttpError(503, "Initle has no initials to play yet. Try again in a little while.");
  return draw.initials[0]!;
}

/**
 * A thing counts once: a name the player already has is not credited again, nor can it be reported again. A
 * correction goes out as the name alone. A name found may be reported as one that shouldn't count, an entry that
 * didn't count as one that should.
 */
async function buildEntryResult(check: EntryCheck, foundNameIds: readonly NameId[], signFor: SignReceipt): Promise<EntryResult> {
  if (check.result === "corrected") return { result: "corrected", name: check.name };
  if (check.result === "not_counted") return { result: "not_counted", receipt: await signFor(EntryReportKind.SHOULD_COUNT) };
  if (foundNameIds.includes(check.nameId)) return { result: "already_found", nameId: check.nameId, name: check.name };
  return { ...check, receipt: await signFor(EntryReportKind.SHOULD_NOT_COUNT) };
}

async function readEndedGame(secret: string, token: string, now: number): Promise<StartedGame> {
  const game = await readGame(secret, token);
  if (now < game.endsAt) throw new HttpError(409, "That game is still being played.");
  return game;
}

async function readReportableGame(secret: string, token: string, now: number): Promise<StartedGame> {
  const game = await readEndedGame(secret, token, now);
  if (now >= game.endsAt + REPORT_WINDOW_MS) throw new HttpError(409, "Reports on that game are closed.");
  return game;
}
