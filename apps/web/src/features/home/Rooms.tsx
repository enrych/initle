import { CONFIG, ROOM_CODE_ALPHABET, ROOM_CODE_MAX_LENGTH, ROOM_CODE_MIN_LENGTH } from "@initle/core/client";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { api } from "../../shared/api/api";
import { saveIdentity } from "../../shared/player/identity";
import { nameToPlayAs } from "../../shared/player/player";
import { ROUTES, roomPath } from "../../shared/routing/routes";
import { errorMessage } from "../../shared/ui/errorMessage";
import { toast } from "../../shared/ui/Toasts";
import { Button, Spinner } from "../../shared/ui/ui";

const NOT_ROOM_CODE_CHARS = new RegExp(`[^${ROOM_CODE_ALPHABET}]`, "g");

type RoomAction = "create" | "join";

/** A live game with friends: create a room, join one by its code, or pick friends to invite. */
export function RoomsCard() {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState<RoomAction | null>(null);

  const enterRoom = async (action: RoomAction, findRoom: () => Promise<string | null>) => {
    // A room seats you under a name: the one you play as from now on, picked or not.
    saveIdentity({ name: nameToPlayAs() });
    setBusy(action);
    try {
      const room = await findRoom();
      if (room) navigate(roomPath(room));
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setBusy(null);
    }
  };
  const create = () => enterRoom("create", async () => (await api.createRoom()).code);
  const join = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < ROOM_CODE_MIN_LENGTH) return toast(`Room codes are ${ROOM_CODE_MIN_LENGTH} letters or more`, "bad");
    void enterRoom("join", () => findRoomToJoin(code));
  };

  return (
    <section aria-labelledby="rooms-heading" className="panel space-y-3 p-4">
      <div>
        <h2 id="rooms-heading" className="font-display text-2xl text-shadow-hard">
          Rooms
        </h2>
        <p className="text-sm font-bold text-muted">
          Live with friends, {CONFIG.MIN_PLAYERS} to {CONFIG.MAX_PLAYERS} players.
        </p>
      </div>
      <Button size="lg" className="w-full" onClick={() => void create()} disabled={busy !== null}>
        {busy === "create" ? <Spinner /> : "Create a room"}
      </Button>
      <form onSubmit={join} className="flex gap-2">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(NOT_ROOM_CODE_CHARS, "").slice(0, ROOM_CODE_MAX_LENGTH))}
          placeholder="Room code"
          aria-label="Room code"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          className="h-14 w-full min-w-0 rounded-2xl field px-4 text-center font-display text-2xl font-bold tracking-[0.4em] placeholder:font-sans placeholder:text-lg placeholder:tracking-normal"
        />
        <Button type="submit" variant="secondary" size="lg" disabled={busy !== null || code.length < ROOM_CODE_MIN_LENGTH}>
          {busy === "join" ? <Spinner /> : "Join"}
        </Button>
      </form>
      <Link to={ROUTES.play} className="flex items-center justify-between gap-3 rounded-2xl bg-bg-deep px-4 py-3 transition hover:-translate-y-0.5">
        <span>
          <span className="block font-display text-lg">⚔️ Play with friends</span>
          <span className="block text-sm font-bold text-muted">Pick friends, start a room. They get a buzz.</span>
        </span>
        <span className="text-2xl" aria-hidden>
          →
        </span>
      </Link>
    </section>
  );
}

/** The room to join by `code`, or null when there is none to join (said why). */
async function findRoomToJoin(code: string): Promise<string | null> {
  const status = await api.roomStatus(code);
  if (!status.exists) {
    toast(`No room called ${code}`, "bad");
    return null;
  }
  if (status.full) {
    toast("That room is full", "bad");
    return null;
  }
  return code;
}
