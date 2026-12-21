// The bodies the room routes take: friend codes to invite.
import { z } from "zod";
import { FRIEND_CODE_RE } from "../players/player";
import { MAX_INVITES } from "./invites";

const FriendCodes = z.array(z.string().regex(FRIEND_CODE_RE)).max(MAX_INVITES);
const PICK_FRIENDS = `Pick up to ${MAX_INVITES} friends.`;

/** A plain room, or one started from the friends list with these friends invited. */
export const CreateRoomRequest = z.object({ invite: FriendCodes.optional() }).strict();
export const CREATE_ROOM_INVALID = { other: "Bad request.", fields: { invite: PICK_FRIENDS } };

export const InviteFriendsRequest = z.object({ friends: FriendCodes }).strict();
export const INVITE_FRIENDS_INVALID = { other: "Bad request.", fields: { friends: PICK_FRIENDS } };
