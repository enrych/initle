// Token hash → account id, per isolate, so hot paths (Solo, rate limits) skip D1. Short-lived: sign-in can move a token.
import { MINUTE_MS } from "@initle/core";
import { TtlCache } from "../platform/ttl-cache";

const accountIdsByTokenHash = new TtlCache<string, string>({ ttlMs: 10 * MINUTE_MS, maxEntries: 10_000 });

export const cachedAccountId = (hash: string): string | null => accountIdsByTokenHash.get(hash) ?? null;

export const rememberAccount = (hash: string, accountId: string): void => accountIdsByTokenHash.set(hash, accountId);

/** This isolate forgets a token's account (it signed in elsewhere or out). */
export const forgetToken = (hash: string): void => accountIdsByTokenHash.delete(hash);

/** This isolate forgets every token of an account (it was deleted). */
export const forgetAccount = (accountId: string): void => accountIdsByTokenHash.deleteWhere((cached) => cached === accountId);
