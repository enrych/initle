// API and room smoke tests: health, room codes, and bots (plain WebSockets) taking seats.
import { ROOM_CODE_RE } from "@initle/core";
import { apiClient, createPlayer, newToken, okBody } from "../support/api";
import { expect, test } from "../support/fixtures";
import { joinRoom, openRoom, ownSeat } from "../support/room-bot";

test("health", async ({ baseURL }) => {
  expect((await apiClient(baseURL!).get("/api/health")).body.ok).toBe(true);
});

test("room codes: a new room exists, unknown and malformed codes don't", async ({ baseURL }) => {
  const api = apiClient(baseURL!);
  const { code } = okBody(await api.post("/api/rooms"), "create a room");
  expect(code).toMatch(ROOM_CODE_RE);
  expect(okBody(await api.get(`/api/rooms/${code}`), "the new room")).toEqual({ exists: true, phase: "lobby", full: false });
  for (const unknown of ["BBBB", "BBBBB", "BBBBBB"]) expect((await api.get(`/api/rooms/${unknown}`)).body.exists, unknown).toBe(false);
  // A room is reached over its socket only: its path answers nothing to plain HTTP, for a room's code or any other.
  for (const path of [code, "BBBB"]) expect((await api.get(`/parties/room/${path}`)).status, path).toBe(404);
});

test("seats: the Room learns a seat's friend code from the token, never from the message", async ({ baseURL }) => {
  const ada = await createPlayer(baseURL!, "Ada");
  const { code } = okBody(await apiClient(baseURL!).post("/api/rooms"), "create a room");
  const adaBot = await joinRoom(baseURL!, code, { name: "Ada", token: ada.token });
  expect(ownSeat(adaBot)!.friendId).toBe(ada.id);
  // A client claiming Ada's friend code in its join is refused whole (unknown field); joining plainly, it gets a seat of
  // its own, not hers.
  const thief = await openRoom(baseURL!, code, "Thief");
  const thiefToken = newToken();
  thief.send({ type: "join", token: thiefToken, name: "Thief", avatar: "🐼", friendId: ada.id });
  await expect.poll(() => thief.errors.map((error) => error.code), { message: "a join claiming a friend code is refused" }).toEqual(["BAD_MESSAGE"]);
  thief.errors.length = 0;
  thief.send({ type: "join", token: thiefToken, name: "Thief", avatar: "🐼" });
  await thief.waitForView((view) => view.me, "join the thief");
  expect(thief.view().me).not.toBe(adaBot.view().me);
  expect(thief.view().players).toHaveLength(2);
  expect(ownSeat(thief)!.friendId).toBeNull();
  // Ada's socket hears the thief arrive, so it outlived the thief's join.
  await adaBot.waitForView((view) => view.players.length === 2, "Ada sees the thief");
  expect(adaBot.isOpen()).toBe(true);
  adaBot.close();
  thief.close();
});
