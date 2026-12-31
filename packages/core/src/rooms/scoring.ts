import type { NamedEntity, EntityId, OpenRound, ScoredEntity } from "./rounds-room";

/**
 * Every name found in the round, with what it scored for each player who found it: 1, plus 1 for every player in the
 * round who didn't find it. So a name is never worth 0, and a name only one player found is worth the size of the
 * round.
 */
export function scoreRound(playerIds: readonly string[], finds: OpenRound["finds"]): ScoredEntity[] {
  const names = findersByName(playerIds, finds);
  return names.map((name) => ({ ...name, points: 1 + playerIds.length - name.finderIds.length }));
}

export function pointsByPlayer(playerIds: readonly string[], names: readonly ScoredEntity[]): Record<string, number> {
  const points: Record<string, number> = Object.fromEntries(playerIds.map((id) => [id, 0]));
  for (const name of names) for (const finderId of name.finderIds) points[finderId]! += name.points;
  return points;
}

/** One entry per name, shown as its first finder got it. */
function findersByName(playerIds: readonly string[], finds: OpenRound["finds"]): (NamedEntity & { finderIds: string[] })[] {
  const names = new Map<EntityId, NamedEntity & { finderIds: string[] }>();
  for (const playerId of playerIds) {
    for (const found of finds[playerId] ?? []) {
      const name = names.get(found.entityId);
      if (name) name.finderIds.push(playerId);
      else names.set(found.entityId, { ...found, finderIds: [playerId] });
    }
  }
  return [...names.values()];
}
