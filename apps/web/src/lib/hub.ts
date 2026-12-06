// One socket per open tab to the hub: tells the server we're online, and brings face-off invites,
// live starts and live scores. Connects only once this device has a player (friends need one anyway).
import type { HubMessage } from "@initle/core/client";
import PartySocket from "partysocket";
import { useEffect, useRef } from "react";
import { getIdentity } from "./identity";
import { cachedMe } from "./social";

let socket: PartySocket | null = null;
let token: string | null = null;
let ping: ReturnType<typeof setInterval> | undefined;
const subs = new Set<(m: HubMessage) => void>();

/** Open (or re-open after a sign-in switch) the hub socket. Safe to call often. */
export function connectHub() {
  if (!cachedMe()) return;
  const t = getIdentity().token;
  if (socket && token === t) return;
  socket?.close();
  token = t;
  const ws = new PartySocket({ host: location.host, party: "hub", room: "main" });
  socket = ws;
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "hello", token: t }));
    clearInterval(ping);
    ping = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "ping" })), 30_000);
  });
  ws.addEventListener("message", (e: MessageEvent) => {
    try {
      const msg = JSON.parse(e.data as string) as HubMessage;
      subs.forEach((fn) => fn(msg));
    } catch {
      // ignore
    }
  });
}

/** Run `fn` for every hub message while the component is mounted. */
export function useHub(fn: (m: HubMessage) => void) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const sub = (m: HubMessage) => ref.current(m);
    subs.add(sub);
    return () => void subs.delete(sub);
  }, []);
}
