// A seat is found again by the token its device sent, but the room keeps only the token's hash: its storage never
// holds a credential. The reducer compares them as it would the tokens.
import { sha256Hex } from "@initle/core";

const HASHED = "sha256:";

/** What the room keeps of the token a device sent. */
export const seatToken = async (deviceToken: string): Promise<string> => HASHED + (await sha256Hex(deviceToken));
