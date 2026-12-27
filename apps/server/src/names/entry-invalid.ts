// What a route that takes an entry answers for a body it can't take: the same in every mode.
import { ENTRY_MAX_LENGTH } from "@initle/core";
import type { InvalidMessages } from "../platform/request";

export const ENTRY_INVALID: InvalidMessages = { other: "Bad request.", fields: { text: `Type a name of up to ${ENTRY_MAX_LENGTH} characters.` } };
