// Each (player, pack) walks its own shuffle of the pack, kept as a position (solo_progress): no repeats until every
// chosen pack is played through, then each starts a new cycle (a new order). Puzzles added meanwhile join the end of
// the current cycle; deleted ones are skipped.
import { hmacSign, permute, utf8 } from "@initle/core";
import { alias, and, devices, eq, inArray, soloProgress, sql } from "@initle/db";
import { type Database, database } from "@initle/db/d1";
import type { Pack } from "../catalogue/puzzles";
import { playersAsP } from "../players/player";

/** A player's place in one pack's Solo shuffle (a solo_progress row). */
export type Place = { cycle: number; size: number; position: number; played: number };

/** Whose Solo: a player, or the hash of a device token (its player found in the same trip as the places). */
export type SoloPlayerRef = { playerId: number } | { tokenHash: string };

/** solo_progress and devices by the names their plans show (players: playersAsP). */
const saved = alias(soloProgress, "s");
const tokenDevices = alias(devices, "d");

const PLACE_COLUMNS = { cycle: saved.cycle, size: saved.cycle_size, position: saved.position, played: saved.played };

/** The player (by id, or by device token hash) and their places in these packs: one row per place, or one empty. */
export const SOLO_QUERIES = {
  placesByPlayer: (orm: Database, playerId: number, packIds: readonly string[]) =>
    orm
      .select({ player_id: playersAsP.id, pack_id: saved.pack_id, place: PLACE_COLUMNS })
      .from(playersAsP)
      .leftJoin(saved, and(eq(saved.player_id, playersAsP.id), inArray(saved.pack_id, [...packIds])))
      .where(eq(playersAsP.id, playerId)),
  placesByToken: (orm: Database, tokenHash: string, packIds: readonly string[]) =>
    orm
      .select({ player_id: tokenDevices.player_id, pack_id: saved.pack_id, place: PLACE_COLUMNS })
      .from(tokenDevices)
      .leftJoin(saved, and(eq(saved.player_id, tokenDevices.player_id), inArray(saved.pack_id, [...packIds])))
      .where(eq(tokenDevices.token_hash, tokenHash)),
  savePlace: (orm: Database, playerId: number, packId: string, place: Place, now: number) =>
    orm
      .insert(soloProgress)
      .values({ player_id: playerId, pack_id: packId, cycle: place.cycle, cycle_size: place.size, position: place.position, played: place.played, updated_at: now })
      .onConflictDoUpdate({
        target: [soloProgress.player_id, soloProgress.pack_id],
        set: {
          cycle: sql`excluded.cycle`,
          cycle_size: sql`excluded.cycle_size`,
          position: sql`excluded.position`,
          played: sql`excluded.played`,
          updated_at: sql`excluded.updated_at`,
        },
      }),
};

/** The player's id and saved places in these packs, or null when there is no such player. */
export async function loadPlaces(db: D1Database, who: SoloPlayerRef, packIds: string[]): Promise<{ playerId: number; places: Map<string, Place> } | null> {
  const orm = database(db);
  const rows = "playerId" in who ? await SOLO_QUERIES.placesByPlayer(orm, who.playerId, packIds) : await SOLO_QUERIES.placesByToken(orm, who.tokenHash, packIds);
  const playerId = rows[0]?.player_id;
  if (playerId === undefined) return null;
  const places = new Map<string, Place>();
  for (const r of rows) if (r.pack_id !== null && r.place) places.set(r.pack_id, r.place);
  return { playerId, places };
}

export async function savePlaces(db: D1Database, playerId: number, places: [string, Place][]): Promise<void> {
  const orm = database(db);
  const now = Date.now();
  const [first, ...rest] = places.map(([packId, place]) => SOLO_QUERIES.savePlace(orm, playerId, packId, place, now));
  if (!first) return;
  await orm.batch([first, ...rest]);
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
