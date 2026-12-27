// A Solo game is kept by the browser, not the server: the server signs the game it started and trusts it back only
// unchanged, so a player can't pick the initials or move the clock.
import { type SoloGame, readSignedJson, signJson } from "@initle/core";
import { z } from "zod";
import { HttpError } from "../platform/errors";

/**
 * A game as the server started it: its id (what its entries' receipts are bound to), its initials, and the time
 * entries count in (the server's clock).
 */
export type StartedGame = Omit<SoloGame, "token"> & { id: string };

/** What the signature is for (core signJson): no other signed value passes as a Solo game. */
const TOKEN_PURPOSE = "solo-game";
const GAME_NOT_VALID = "That game can't be played any more. Start a new one.";

// The signature says this Worker's secret signed the value, not which build did: one signed in another shape is
// refused like a forged one.
const SignedGame = z.strictObject({
  id: z.uuid(),
  initials: z.string().regex(/^[A-Z]+$/),
  startedAt: z.number().int(),
  endsAt: z.number().int(),
}) satisfies z.ZodType<StartedGame>;

export const signGame = (secret: string, game: StartedGame): Promise<string> => signJson(secret, game, TOKEN_PURPOSE);

/** The game `token` was signed for, or a 400 when it is forged, altered or not a game's token. */
export async function readGame(secret: string, token: string): Promise<StartedGame> {
  const game = SignedGame.safeParse(await readSignedJson(secret, token, TOKEN_PURPOSE));
  if (!game.success) throw new HttpError(400, GAME_NOT_VALID);
  return game.data;
}
