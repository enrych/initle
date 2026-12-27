// What a player may send as an entry: the one schema every input, route and socket that takes an entry validates
// with, and the server's check applies again.
import { z } from "zod";
import { ENTRY_MAX_LENGTH } from "./entry-length";

/** An entry's text as the server takes it: trimmed, 1 to ENTRY_MAX_LENGTH characters. */
export const EntryText = z.string().trim().min(1).max(ENTRY_MAX_LENGTH);

/** Room for an entry's receipt (the server's signature of it) for the longest entry, each character as 4 bytes of UTF-8. */
const ENTRY_RECEIPT_MAX_LENGTH = 1024;

/** A receipt as a report sends it back: opaque here, read only by the server that signed it. */
export const EntryReceiptText = z.string().min(1).max(ENTRY_RECEIPT_MAX_LENGTH);
