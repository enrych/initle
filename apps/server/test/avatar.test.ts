// A player's avatar (#201): the photo of their Google sign-in when they have one and show it, else the emoji they
// picked. Read through the HTTP API, wherever it shows a player.
import { AVATARS, TOKEN_HEADER, dayNumber, emojiAvatar, type Avatar, type FriendRow, type Leaderboard, type Me, type MyInvite, type Profile, type RoundsRoom } from "@initle/core";
import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { describePendingSignIn, signInWith } from "../src/auth/sign-in";
import { forgetBoards, friendsBoard, globalBoard } from "../src/daily/boards";
import worker from "../src/index";
import { findPlayerByFriendCode, findPlayerByToken } from "../src/players/player-repo";
import { readPlayerToken } from "../src/players/player-token";
import { publicProfile } from "../src/players/players";
import { inviteTargets, listInvites } from "../src/rooms/invites";
import { PLAYER_TOKEN_SECRET, countingDb, db, newToken, setStreak, signInWithGoogle, tokenOf } from "./helpers";

const [EMOJI, OTHER_EMOJI] = AVATARS;
const PHOTO = "https://lh3.googleusercontent.com/a/ada=s96-c";
const OTHER_PHOTO = "https://lh3.googleusercontent.com/a/ada-work=s96-c";
const photoAvatar = (photoUrl: string, emoji: string = EMOJI): Avatar => ({ kind: "photo", photoUrl, emoji });

let n = 0;
/** A Google user id unique to a test. */
const newGoogleUser = () => `avatar-${++n}`;

async function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "cf-connecting-ip": `10.201.${++n >> 8}.${n & 255}` };
  if (init.token) headers["x-initle-token"] = init.token;
  const ctx = createExecutionContext();
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  const res = await worker.fetch(new Request(`https://initle.test${path}`, { method: init.method ?? "GET", headers, body }), env, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  return { status: res.status, text, body: JSON.parse(text) as any, token: res.headers.get(TOKEN_HEADER) };
}

type Device = { name: string; token: string; accountId: string; id: number; code: string };

/** A device whose player picked EMOJI, holding the token the server handed it. */
async function newDevice(name: string): Promise<Device> {
  const saved = await call("/api/me", { method: "POST", token: newToken(), body: { name, avatar: EMOJI } });
  const player = (await findPlayerByFriendCode(db, saved.body.id))!;
  return { name, token: saved.token!, accountId: player.account_id, id: player.id, code: player.friend_code };
}

const saveProfile = async (device: Pick<Device, "name" | "token">, settings: { avatar?: string; showPhoto?: unknown }): Promise<Me> =>
  (await call("/api/me", { method: "POST", token: device.token, body: { name: device.name, avatar: EMOJI, ...settings } })).body;

/** Two friends, each with a streak: both are on the streak board. */
async function adaAndBo() {
  const [ada, bo] = [await newDevice("Ada"), await newDevice("Bo")];
  await call("/api/friends", { method: "POST", token: bo.token, body: { code: ada.code } });
  for (const device of [ada, bo]) await setStreak(device.id, 3, 3, dayNumber(Date.now()));
  return { ada, bo };
}

/**
 * Every response that shows Ada: to herself, to anyone with her friend code, and to her friend Bo on his friends
 * list, the streak board and an invite from her; and the room Bo invites her into, whose lobby shows her as invited to
 * everyone in it and on its stage screen.
 */
async function everythingShowingAda(ada: Device, bo: Device) {
  const hers = await call("/api/rooms", { method: "POST", token: ada.token, body: { invite: [bo.code] } });
  const his = await call("/api/rooms", { method: "POST", token: bo.token, body: { invite: [ada.code] } });
  const lobby = await runInDurableObject(env.Room.get(env.Room.idFromName(his.body.code)), (room) => (room as unknown as { state: RoundsRoom }).state.invites);
  return {
    me: await call("/api/me", { token: ada.token }),
    profile: await call(`/api/players/${ada.code}`),
    friendsList: await call("/api/friends", { token: bo.token }),
    streakBoard: await call("/api/leaderboard", { token: bo.token }),
    invites: await call("/api/invites", { token: bo.token }),
    herRoom: hers.body.code as string,
    lobby,
  };
}

/** Ada's avatar in each of them. */
async function avatarsOf(ada: Device, bo: Device) {
  const shown = await everythingShowingAda(ada, bo);
  return {
    me: (shown.me.body as Me).avatar,
    profile: (shown.profile.body as Profile).avatar,
    friendsList: (shown.friendsList.body.players as FriendRow[]).find((row) => row.id === ada.code)!.avatar,
    streakBoard: (shown.streakBoard.body as Leaderboard).streaks.find((row) => row.id === ada.code)!.avatar,
    inviteFromHer: (shown.invites.body.invites as MyInvite[]).find((invite) => invite.room === shown.herRoom)!.from.avatar,
    lobbyInvite: shown.lobby.find((invite) => invite.friendId === ada.code)!.avatar,
  };
}

/**
 * `avatar` wherever Ada is shown. A lobby shows an invited friend by their emoji alone: an invite is seen by the whole
 * room whether or not she ever comes, so her photo is there only once she takes a seat.
 */
const everywhere = (avatar: Avatar) => ({ me: avatar, profile: avatar, friendsList: avatar, streakBoard: avatar, inviteFromHer: avatar, lobbyInvite: emojiAvatar(avatar.emoji) });

/** Where `needle` is in the parsed responses `sent`: paths like `friendsList.body.players.#.avatar.photoUrl`, a list's index as `#`. */
function placesOf(sent: Record<string, unknown>, needle: string): string[] {
  const paths = Object.entries(sent).flatMap(([name, response]) => pathsOf(response, needle, [name]));
  return [...new Set(paths.filter((path) => !path.endsWith(".text")).map((path) => path.replace(/\.\d+\./g, ".#.")))];
}

function pathsOf(value: unknown, needle: string, path: string[]): string[] {
  if (typeof value === "string") return value.includes(needle) ? [path.join(".")] : [];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => pathsOf(child, needle, [...path, key]));
}

// The streak board is kept 10 s per isolate: an earlier test's copy doesn't have this test's players.
beforeEach(forgetBoards);

describe("a player's avatar", () => {
  it("is the emoji they picked while they are a guest, wherever they are shown", async () => {
    const { ada, bo } = await adaAndBo();
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(emojiAvatar(EMOJI)));
    // The switch is on from the start, so the photo shows from the first sign-in.
    expect((await call("/api/me", { token: ada.token })).body).toMatchObject({ showPhoto: true });
  });

  it("is their Google photo once they sign in, wherever they are shown, with their emoji for when it doesn't load", async () => {
    const { ada, bo } = await adaAndBo();
    // Bo's streak board, read before Ada signs in: this isolate must not keep showing her emoji.
    await call("/api/leaderboard", { token: bo.token });
    await signInWithGoogle(ada.accountId, newGoogleUser(), PHOTO);
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(photoAvatar(PHOTO)));
    expect(await avatarsOf(bo, ada)).toEqual(everywhere(emojiAvatar(EMOJI)));
  });

  it("goes back to their emoji when they turn the photo off, everywhere, and to the photo when they turn it on again", async () => {
    const { ada, bo } = await adaAndBo();
    await signInWithGoogle(ada.accountId, newGoogleUser(), PHOTO);

    expect(await saveProfile(ada, { showPhoto: false })).toMatchObject({ showPhoto: false, avatar: emojiAvatar(EMOJI) });
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(emojiAvatar(EMOJI)));
    // A save that doesn't name the switch leaves it as it is.
    expect(await saveProfile(ada, { avatar: OTHER_EMOJI })).toMatchObject({ showPhoto: false, avatar: emojiAvatar(OTHER_EMOJI) });

    expect(await saveProfile(ada, { avatar: OTHER_EMOJI, showPhoto: true })).toMatchObject({ showPhoto: true, avatar: photoAvatar(PHOTO, OTHER_EMOJI) });
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(photoAvatar(PHOTO, OTHER_EMOJI)));
  });

  it("stays the emoji when Google gave no photo", async () => {
    const { ada, bo } = await adaAndBo();
    await signInWithGoogle(ada.accountId, newGoogleUser(), null);
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(emojiAvatar(EMOJI)));
  });

  it("with two sign-ins, is the photo of the one saved first that has a photo", async () => {
    const { ada } = await adaAndBo();
    const [first, second, third] = [newGoogleUser(), newGoogleUser(), newGoogleUser()];
    await signInWithGoogle(ada.accountId, first, null);
    await signInWithGoogle(ada.accountId, second, PHOTO);
    await signInWithGoogle(ada.accountId, third, OTHER_PHOTO);
    await db.prepare("UPDATE identities SET created_at = CASE subject WHEN ?1 THEN 1 WHEN ?2 THEN 2 ELSE 3 END WHERE subject IN (?1, ?2, ?3)").bind(first, second, third).run();
    expect((await call(`/api/players/${ada.code}`)).body.avatar).toEqual(photoAvatar(PHOTO));
  });

  it("is the emoji again on a device that signed out, a new guest; the account keeps showing its photo", async () => {
    const { ada, bo } = await adaAndBo();
    const google = newGoogleUser();
    await signInWithGoogle(ada.accountId, google, PHOTO);
    const phone = await newDevice("Ada's phone");
    await signInWith(db, "google", google, phone.accountId);
    expect((await call("/api/me", { token: await tokenOf({ account_id: ada.accountId }) })).body).toMatchObject({ id: ada.code, avatar: photoAvatar(PHOTO) });

    // Signed out, the phone drops Ada's token and starts again with a new one of its own.
    const guest = (await call("/api/me", { token: newToken() })).body as Me;
    expect(guest.id).not.toBe(ada.code);
    expect(guest.avatar.kind).toBe("emoji");
    expect(await avatarsOf(ada, bo)).toEqual(everywhere(photoAvatar(PHOTO)));
  });

  it("is what the account a sign-in would merge into is shown with", async () => {
    const { ada } = await adaAndBo();
    const google = newGoogleUser();
    await signInWithGoogle(ada.accountId, google, PHOTO);
    const guest = await newDevice("Guest");
    expect((await describePendingSignIn(db, "google", google, guest.id))?.account.avatar).toEqual(photoAvatar(PHOTO));
  });
});

describe("the Google profile behind an avatar", () => {
  it("reaches the app only as the photo's URL, in avatars: never the Google name or the email", async () => {
    const { ada, bo } = await adaAndBo();
    const google = newGoogleUser();
    await signInWithGoogle(ada.accountId, google, PHOTO);
    const { herRoom: _herRoom, ...shown } = await everythingShowingAda(ada, bo);
    const sent = { ...shown, account: await call("/api/account", { token: ada.token }), saved: await call("/api/me", { method: "POST", token: ada.token, body: { name: ada.name, avatar: EMOJI } }) };

    expect(JSON.stringify(sent)).not.toContain(`Google Name ${google}`);
    expect(JSON.stringify(sent)).not.toContain(`${google}@example.com`);
    expect(placesOf(sent, PHOTO)).toEqual([
      "me.body.avatar.photoUrl",
      "profile.body.avatar.photoUrl",
      "friendsList.body.players.#.avatar.photoUrl",
      "streakBoard.body.streaks.#.avatar.photoUrl",
      "invites.body.invites.#.from.avatar.photoUrl",
      "saved.body.avatar.photoUrl",
    ]);
  });
});

describe("the streak board's kept copy", () => {
  it("stays when a sign-in brings the photo it already had, and is dropped when the photo changed", async () => {
    const { ada, bo } = await adaAndBo();
    const google = newGoogleUser();
    await signInWithGoogle(ada.accountId, google, PHOTO);
    const adaOnTheBoard = async () => ((await call("/api/leaderboard", { token: bo.token })).body as Leaderboard).streaks.find((row) => row.id === ada.code)!.avatar;
    expect(await adaOnTheBoard()).toEqual(photoAvatar(PHOTO));

    // Written behind the Worker's back: only a board read again shows it.
    await db.prepare("UPDATE players SET avatar = ? WHERE id = ?").bind(OTHER_EMOJI, ada.id).run();
    await signInWithGoogle(ada.accountId, google, PHOTO);
    expect(await adaOnTheBoard()).toEqual(photoAvatar(PHOTO));

    await signInWithGoogle(ada.accountId, google, OTHER_PHOTO);
    expect(await adaOnTheBoard()).toEqual(photoAvatar(OTHER_PHOTO, OTHER_EMOJI));
  });
});

describe("reading avatars", () => {
  it("costs no D1 trip of its own: each list of players is still one statement", async () => {
    const { ada, bo } = await adaAndBo();
    await signInWithGoogle(ada.accountId, newGoogleUser(), PHOTO);
    await call("/api/rooms", { method: "POST", token: ada.token, body: { invite: [bo.code] } });
    const boPlayer = (await findPlayerByToken(db, await readPlayerToken(PLAYER_TOKEN_SECRET, bo.token)))!;
    const { db: counted, trips } = countingDb(db);
    const tripsOf = async (read: () => Promise<unknown>) => {
      const before = trips.n;
      await read();
      return trips.n - before;
    };
    // Without VAPID keys an invite reads nothing about pushes: only its friends.
    const noPush = { ...env, DB: counted, VAPID_PRIVATE_KEY: "" } as Env;

    const adaToken = await readPlayerToken(PLAYER_TOKEN_SECRET, ada.token);
    expect(await tripsOf(() => findPlayerByToken(counted, adaToken))).toBe(1);
    expect(await tripsOf(() => publicProfile(counted, ada.code))).toBe(1);
    expect(await tripsOf(() => friendsBoard(counted, boPlayer, dayNumber(Date.now())))).toBe(1);
    forgetBoards();
    // The viewer's own place on the Daily's board is a fresh read of its own: a viewer without one reads only the boards.
    expect(await tripsOf(() => globalBoard(counted, null, dayNumber(Date.now())))).toBe(1);
    expect(await tripsOf(() => inviteTargets(noPush, boPlayer, [ada.code]))).toBe(1);
    expect(await tripsOf(() => listInvites(noPush, boPlayer))).toBe(1);
  });
});
