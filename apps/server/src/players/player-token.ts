// Who a device is: the token the server signed for its player (a JWT whose `sub` is the player's account id), so
// answering it needs no table. A device that has none yet sends a random token it made itself, which names no player.
import { readJwt, signJwt } from "@initle/core";
import { z } from "zod";
import { requireSigningSecret } from "../platform/signing-secret";

export enum TokenKind {
  /** Signed by this server for the player with this account id. */
  ACCOUNT = "account",
  /** Not signed by this server: a random token the device made itself, a forged one, or one signed with a secret since rotated. */
  UNREADABLE = "unreadable",
}

export type PlayerToken = { kind: TokenKind.ACCOUNT; accountId: string } | { kind: TokenKind.UNREADABLE };

const PlayerClaims = z.object({ sub: z.uuid() });

/** The secret that signs players' tokens, or a 503 when the Worker has none: then no request can be told who it is. */
export const requirePlayerTokenSecret = (env: Pick<Env, "PLAYER_TOKEN_SECRET">): string => requireSigningSecret(env, "PLAYER_TOKEN_SECRET", "Initle");

/** The token that says a device plays as the player with this account id. The same every time it is asked for. */
export const signPlayerToken = (secret: string, accountId: string): Promise<string> => signJwt(secret, { sub: accountId });

/** What the token a device sent says about it. */
export async function readPlayerToken(secret: string, raw: string): Promise<PlayerToken> {
  const claims = PlayerClaims.safeParse(await readJwt(secret, raw));
  return claims.success ? { kind: TokenKind.ACCOUNT, accountId: claims.data.sub } : { kind: TokenKind.UNREADABLE };
}

/** Whether `token` is the one signed for this account: then the device needn't be sent it again. */
export const isTokenOf = (token: PlayerToken, accountId: string) => token.kind === TokenKind.ACCOUNT && token.accountId === accountId;
