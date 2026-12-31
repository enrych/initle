// What a player may report from a game's reveal (Solo, a room): the server signs each entry it answers that could be
// reported, and takes a report only with that receipt back, unchanged, in the game it was entered in.
import { EntryReportKind, readSignedJson, signJson } from "@initle/core";
import { z } from "zod";
import { HttpError } from "../platform/errors";

/** The game an entry was made in, as its receipt names it: made only by soloGame, roomRound and dailyGame. */
const ReceiptGame = z.string().min(1).brand<"ReceiptGame">();
type ReceiptGame = z.infer<typeof ReceiptGame>;

/** Where an entry was made: its game, and the initials it was entered under (a room's next game plays its round indexes again). */
export type EntryPlace = { game: ReceiptGame; initials: string };

/**
 * An entry as it may be reported: where it was made, its text as typed, and which report it takes: that it should
 * have counted, or that the entity it was credited as shouldn't have.
 */
export type EntryReceipt = EntryPlace & { text: string } & ({ kind: typeof EntryReportKind.SHOULD_COUNT } | { kind: typeof EntryReportKind.SHOULD_NOT_COUNT; entityId: number });

/** What the signature is for (core signJson): no other signed value, a game's token included, passes as a receipt. */
const RECEIPT_PURPOSE = "entry-receipt";
const RECEIPT_NOT_VALID = "That entry can't be reported.";

const SignedEntry = { game: ReceiptGame, initials: z.string().regex(/^[A-Z]+$/), text: z.string().min(1) };
const SignedReceipt = z.discriminatedUnion("kind", [
  z.strictObject({ ...SignedEntry, kind: z.literal(EntryReportKind.SHOULD_COUNT) }),
  z.strictObject({ ...SignedEntry, kind: z.literal(EntryReportKind.SHOULD_NOT_COUNT), entityId: z.number().int().positive() }),
]) satisfies z.ZodType<EntryReceipt>;

/** A Solo game, by the id its token carries. */
export const soloGame = (gameId: string): ReceiptGame => ReceiptGame.parse(`solo:${gameId}`);

/** A round of a room's game, by the room's code and the round's index. */
export const roomRound = (roomCode: string, roundIndex: number): ReceiptGame => ReceiptGame.parse(`room:${roomCode}:${roundIndex}`);

/** A player's Daily, by its day number: one per player and day, so a receipt never passes in another player's reveal. */
export const dailyGame = (day: number, playerId: number): ReceiptGame => ReceiptGame.parse(`daily:${day}:${playerId}`);

export const signReceipt = (secret: string, receipt: EntryReceipt): Promise<string> => signJson(secret, receipt, RECEIPT_PURPOSE);

/** The entry `receipt` was signed for at `place`, or a 400 when it is forged, altered or from another game or initials. */
export async function readReceipt(secret: string, receipt: string, place: EntryPlace): Promise<EntryReceipt> {
  const signed = SignedReceipt.safeParse(await readSignedJson(secret, receipt, RECEIPT_PURPOSE));
  if (!signed.success || signed.data.game !== place.game || signed.data.initials !== place.initials) throw new HttpError(400, RECEIPT_NOT_VALID);
  return signed.data;
}
