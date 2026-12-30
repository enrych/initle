import { HttpError } from "./errors";

/** The Worker's HMAC secrets. Each signs its own kind of value, so rotating one never touches the others. */
export const SIGNING_SECRET_NAMES = ["PROGRESS_SECRET", "PLAYER_TOKEN_SECRET"] as const;
export type SigningSecretName = (typeof SIGNING_SECRET_NAMES)[number];

/**
 * The secret `name` that signs what the Worker hands a browser and trusts back only unchanged (a player's token, a
 * sign-in's cookies, a Solo game), or a 503 when the Worker has none: `feature` fails closed and loudly rather than
 * hand out what it couldn't check later.
 */
export function requireSigningSecret<N extends SigningSecretName>(env: Pick<Env, N>, name: N, feature: string): string {
  const secret = env[name];
  if (secret) return secret;
  console.error(`${name} is not set: ${feature} is unavailable. Add it with \`wrangler secret put ${name}\`.`);
  throw new HttpError(503, `${feature} is unavailable right now. Try again soon.`);
}
