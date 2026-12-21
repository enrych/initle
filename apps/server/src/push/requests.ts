// The bodies the push routes take: a browser's PushSubscription.toJSON(), or its endpoint.
import { z } from "zod";

const MAX_ENDPOINT_LENGTH = 1024;
const MAX_KEY_LENGTH = 256;

export const Endpoint = z.string().max(MAX_ENDPOINT_LENGTH);

export const SubscribeRequest = z
  .object({
    endpoint: Endpoint,
    expirationTime: z.number().nullable().optional(),
    keys: z.object({ p256dh: z.string().max(MAX_KEY_LENGTH), auth: z.string().max(MAX_KEY_LENGTH) }).strict(),
  })
  .strict();
export type SubscribeRequest = z.infer<typeof SubscribeRequest>;
export const SUBSCRIBE_INVALID = { other: "Bad push subscription." };

export const UnsubscribeRequest = z.object({ endpoint: Endpoint }).strict();
export const UNSUBSCRIBE_INVALID = { other: "Missing endpoint." };
