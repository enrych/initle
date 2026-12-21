// Each (player, pack) walks its own shuffle of the pack, kept as a position (solo_progress): no repeats until every
// chosen pack is played through, then each starts a new cycle (a new order). Puzzles added meanwhile join the end of
// the current cycle; deleted ones are skipped.
import { hmacSign, permute, utf8 } from "@initle/core";
import type { Pack } from "../catalogue/puzzles";
import { placeholders } from "../platform/sql";

/** A player's place in one pack's Solo shuffle (a solo_progress row). */
export type Place = { cycle: number; size: number; position: number; played: number };

/** Whose Solo: a player, or the hash of a device token (its player found in the same trip as the places). */
export type SoloPlayerRef = { playerId: number } | { tokenHash: string };

/** The player (by id, or by device token hash) and their places in these packs: one row per place, or one empty. */
export const SOLO_SQL = {
  placesByPlayer: (n: number) => `SELECT p.id AS player_id, s.pack_id, s.cycle, s.cycle_size, s.position, s.played
    FROM players p LEFT JOIN solo_progress s ON s.player_id = p.id AND s.pack_id IN (${placeholders(n)}) WHERE p.id = ?`,
  placesByToken: (n: number) => `SELECT d.player_id, s.pack_id, s.cycle, s.cycle_size, s.position, s.played
    FROM devices d LEFT JOIN solo_progress s ON s.player_id = d.player_id AND s.pack_id IN (${placeholders(n)}) WHERE d.token_hash = ?`,
  savePlace: `INSERT INTO solo_progress (player_id, pack_id, cycle, cycle_size, position, played, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT (player_id, pack_id) DO UPDATE SET cycle = excluded.cycle, cycle_size = excluded.cycle_size,
               position = excluded.position, played = excluded.played, updated_at = excluded.updated_at`,
};

type PlaceRow = { player_id: number; pack_id: string | null; cycle: number; cycle_size: number; position: number; played: number };

/** The player's id and saved places in these packs, or null when there is no such player. */
export async function loadPlaces(db: D1Database, who: SoloPlayerRef, packIds: string[]): Promise<{ playerId: number; places: Map<string, Place> } | null> {
  const byId = "playerId" in who;
  const rows = (
    await db
      .prepare(byId ? SOLO_SQL.placesByPlayer(packIds.length) : SOLO_SQL.placesByToken(packIds.length))
      .bind(...packIds, byId ? who.playerId : who.tokenHash)
      .all<PlaceRow>()
  ).results;
  const playerId = rows[0]?.player_id;
  if (playerId === undefined) return null;
  const places = new Map<string, Place>();
  for (const r of rows) if (r.pack_id !== null) places.set(r.pack_id, { cycle: r.cycle, size: r.cycle_size, position: r.position, played: r.played });
  return { playerId, places };
}

export async function savePlaces(db: D1Database, playerId: number, places: [string, Place][]): Promise<void> {
  if (places.length === 0) return;
  const now = Date.now();
  await db.batch(places.map(([packId, { cycle, size, position, played }]) => db.prepare(SOLO_SQL.savePlace).bind(playerId, packId, cycle, size, position, played, now)));
}

/**
 * The key of one (player, pack, cycle) shuffle: 32 bits of an HMAC under the server's secret, domain-separated from
 * the progress tokens it also signs, so nobody can work out a player's order.
 */
export async function soloKey(secret: string, playerId: number, pack: string, cycle: number): Promise<number> {
  const mac = await hmacSign(secret, utf8(`solo-order\0${playerId}\0${pack}\0${cycle}`));
  return new DataView(mac.buffer).getUint32(0);
}

/**
 * The puzzle number at `position` of a cycle: first the numbers 1..size in the order shuffled by `key`, then the
 * numbers added since the cycle began, in order. Every number once per cycle.
 */
export function soloSeq(key: number, place: Place, position: number): number {
  return position >= place.size ? position + 1 : 1 + permute(position, place.size, key);
}

/** One request's walk through the chosen packs' places: which moved, and whether a new cycle began. */
export class SoloWalk {
  private readonly places: Map<string, Place>;
  private readonly changed = new Set<string>();
  cycled = false;

  constructor(
    private readonly packs: Pack[],
    saved: Map<string, Place>,
  ) {
    this.places = new Map(packs.map((p) => [p.id, saved.get(p.id) ?? { cycle: 0, size: p.maxSeq, position: 0, played: 0 }]));
  }

  placeOf(pack: Pack): Place {
    return this.places.get(pack.id)!;
  }

  /** Positions left in the pack's cycle: every number it shuffled and every one added since. */
  positionsLeft(pack: Pack): number {
    const place = this.placeOf(pack);
    return Math.max(0, Math.max(place.size, pack.maxSeq) - place.position);
  }

  /** The next positions of the pack's cycle, at most `n`. */
  nextPositions(pack: Pack, n: number): number[] {
    const place = this.placeOf(pack);
    const end = Math.min(place.position + n, Math.max(place.size, pack.maxSeq));
    const positions: number[] = [];
    for (let at = place.position; at < end; at++) positions.push(at);
    return positions;
  }

  /** The chosen packs' puzzles not yet served this cycle (from the packs' counts). */
  remaining(): number {
    return this.packs.reduce((n, p) => n + (this.positionsLeft(p) === 0 ? 0 : Math.max(0, p.count - this.placeOf(p).played)), 0);
  }

  /** Every chosen pack starts a new cycle, in a new order. */
  startNewCycle(): void {
    for (const p of this.packs) {
      this.places.set(p.id, { cycle: this.placeOf(p).cycle + 1, size: p.maxSeq, position: 0, played: 0 });
      this.changed.add(p.id);
    }
    this.cycled = true;
  }

  /** The pack's place moves past `position`; `served`: a puzzle was served there. */
  passPosition(pack: Pack, position: number, served: boolean): void {
    const place = this.placeOf(pack);
    this.places.set(pack.id, { ...place, position: position + 1, played: place.played + (served ? 1 : 0) });
    this.changed.add(pack.id);
  }

  /** The places this walk moved. */
  changedPlaces(): [string, Place][] {
    return [...this.changed].map((id) => [id, this.places.get(id)!]);
  }
}
