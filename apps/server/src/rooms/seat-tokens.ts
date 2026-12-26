// A seat is found again by its device token, but the room keeps only the token's hash: its storage never holds a
// credential. The reducer compares them as it would the tokens.
import { sha256Hex } from "@initle/core";

const HASHED = "sha256:";

/** What the room keeps of a device token. */
export const seatToken = async (deviceToken: string): Promise<string> => HASHED + (await sha256Hex(deviceToken));
