// The hub: one Durable Object every open Initle tab keeps a socket to (party "hub", room "main").
// It knows who is online right now and pushes face-off invites, starts and live scores.
// Face-off state itself lives in D1 (src/faceoff.ts); the hub only relays.
import type { HubMessage } from "@initle/core";
import { Server, type Connection } from "partyserver";
import { findPlayer } from "./social";

type HubState = { playerId: string } | null;

export const HUB_ROOM = "main";

export class Hub extends Server<Env> {
  static options = { hibernate: true };

  async onMessage(conn: Connection<HubState>, raw: string | ArrayBuffer | ArrayBufferView) {
    if (typeof raw !== "string") return;
    let msg: { type?: unknown; token?: unknown };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "ping") return this.send(conn, { type: "pong", serverNow: Date.now() });
    if (msg.type !== "hello" || typeof msg.token !== "string" || !/^[0-9a-f]{16,128}$/.test(msg.token)) return;
    const player = await findPlayer(this.env.DB, msg.token).catch(() => null);
    if (!player) return conn.close(4001, "unknown player");
    conn.setState({ playerId: player.id });
    this.send(conn, { type: "ready", playerId: player.id });
    await this.env.DB.prepare("UPDATE players SET last_seen = ? WHERE id = ?").bind(Date.now(), player.id).run().catch(() => {});
  }

  private send(conn: Connection, msg: HubMessage) {
    try {
      conn.send(JSON.stringify(msg));
    } catch {
      // closing socket
    }
  }

  /** RPC: which of these players have Initle open right now. */
  async online(ids: string[]): Promise<string[]> {
    const want = new Set(ids);
    const on = new Set<string>();
    for (const c of this.getConnections<HubState>()) if (c.state?.playerId && want.has(c.state.playerId)) on.add(c.state.playerId);
    return [...on];
  }

  /** RPC: push a message to every open tab of these players. */
  async notify(ids: string[], msg: HubMessage): Promise<void> {
    const want = new Set(ids);
    for (const c of this.getConnections<HubState>()) if (c.state?.playerId && want.has(c.state.playerId)) this.send(c, msg);
  }
}
