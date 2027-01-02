import type { EntityDetails, EntityId, RoomStatus, StuckHint } from "@initle/core/client";
import { call, request } from "./http";

/** Creates a room owned by this player, inviting these friends (friend codes) when given. Rooms are limited per account. */
export const postRoom = <T>(body: { invite: string[] } | undefined) => call<T>("/api/rooms", { method: "POST", body: body && JSON.stringify(body) });

export const api = {
  createRoom: () => postRoom<{ code: string }>(undefined),
  roomStatus: (code: string) => request<RoomStatus>(`/api/rooms/${encodeURIComponent(code)}`),
  entityDetails: (entityId: EntityId) => request<EntityDetails>(`/api/entities/${entityId}`),
  stuckHint: (initials: string) => request<StuckHint>(`/api/stuck-hints/${encodeURIComponent(initials)}`),
};
