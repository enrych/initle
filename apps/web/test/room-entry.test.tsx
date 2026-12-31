// @vitest-environment happy-dom
// Play with friends (#300): create a room, or join one by its code.
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { RouterProvider, createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomEntry } from "../src/features/invites/RoomEntry";
import { api } from "../src/shared/api/api";
import { IDENTITY_KEY, getIdentity } from "../src/shared/player/identity";
import { toast } from "../src/shared/ui/Toasts";

vi.mock("../src/shared/api/api", () => ({ api: { createRoom: vi.fn(), roomStatus: vi.fn() } }));
vi.mock("../src/shared/ui/Toasts", () => ({ toast: vi.fn() }));

const TOKEN = "a-device-token-of-its-own";
const ROOM = "BCDF";

let container: HTMLElement;
let root: Root;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  vi.mocked(api.createRoom).mockReset();
  vi.mocked(api.roomStatus).mockReset();
  vi.mocked(toast).mockReset();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function showRoomEntry(name: string) {
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ token: TOKEN, name }));
  router = createMemoryRouter([{ path: "*", element: <RoomEntry /> }], { initialEntries: ["/play"] });
  act(() => root.render(<RouterProvider router={router} />));
}

const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name)!;
const path = () => router.state.location.pathname;
const settle = () => act(async () => {});

function typeCode(text: string) {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Room code"]')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("starting or joining a room", () => {
  it("creates a room and goes into it", async () => {
    vi.mocked(api.createRoom).mockResolvedValue({ code: ROOM });
    showRoomEntry("Ana Lima");
    act(() => button("Create a room").click());
    await settle();
    expect(path()).toBe(`/r/${ROOM}`);
  });

  it("seats a player who never picked a name under the name they play as", async () => {
    vi.mocked(api.createRoom).mockResolvedValue({ code: ROOM });
    showRoomEntry("");
    act(() => button("Create a room").click());
    await settle();
    expect(getIdentity().name).not.toBe("");
  });

  it("joins a room by its code", async () => {
    vi.mocked(api.roomStatus).mockResolvedValue({ exists: true, full: false, phase: "lobby" });
    showRoomEntry("Ana Lima");
    typeCode(ROOM.toLowerCase());
    act(() => button("Join").click());
    await settle();
    expect(api.roomStatus).toHaveBeenCalledWith(ROOM);
    expect(path()).toBe(`/r/${ROOM}`);
  });

  it("stays on Home and says so when no room has that code", async () => {
    vi.mocked(api.roomStatus).mockResolvedValue({ exists: false });
    showRoomEntry("Ana Lima");
    typeCode(ROOM);
    act(() => button("Join").click());
    await settle();
    expect(path()).toBe("/play");
    expect(toast).toHaveBeenCalledWith(`No room called ${ROOM}`, "bad");
  });
});
