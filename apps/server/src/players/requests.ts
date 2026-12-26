// The bodies the player routes take.
import { AVATARS, FRIEND_CODE_RE } from "@initle/core";
import { z } from "zod";

/** Room for spaces and accents around a name; checkName trims it to its real limit. */
const MAX_NAME_INPUT = 64;
const MAX_CODE_INPUT = 16;

export const ProfileRequest = z
  .object({
    name: z.string().max(MAX_NAME_INPUT),
    avatar: z.enum(AVATARS),
    showPhoto: z.boolean().optional(),
    hidden: z.boolean().optional(),
    reminders: z.boolean().optional(),
  })
  .strict();
export type ProfileRequest = z.infer<typeof ProfileRequest>;
export const PROFILE_INVALID = { other: "Bad request.", fields: { name: "Pick a name.", avatar: "Pick an avatar." } };

/** A friend code as typed: any case, spaces around it. */
export const AddFriendRequest = z.object({ code: z.string().max(MAX_CODE_INPUT).transform((code) => code.trim().toUpperCase()).pipe(z.string().regex(FRIEND_CODE_RE)) }).strict();
export const ADD_FRIEND_INVALID = { other: "Bad request.", fields: { code: "Friend codes are 6 or 7 letters and numbers." } };
