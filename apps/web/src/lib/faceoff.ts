import type { FaceoffPuzzle, FaceoffSummary, FaceoffTurn } from "@initle/core/client";
import { ApiError } from "./api";
import { authHeaders } from "./social";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...authHeaders(), ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError("You seem to be offline.");
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw Object.assign(new ApiError(body.error ?? `Request failed (${res.status})`), { status: res.status });
  return body;
}

const post = <T>(path: string, body: unknown = {}) => call<T>(path, { method: "POST", body: JSON.stringify(body) });

export const faceoffs = {
  list: () => call<{ faceoffs: FaceoffSummary[] }>("/api/faceoffs").then((r) => r.faceoffs),
  create: (opponent: string, packs: string[], durationMs: number) => post<{ faceoff: FaceoffSummary }>("/api/faceoffs", { opponent, packs, durationMs }).then((r) => r.faceoff),
  get: (id: string) => call<{ faceoff: FaceoffSummary; puzzle: FaceoffPuzzle | null; serverNow: number }>(`/api/faceoffs/${id}`),
  play: (id: string) => post<{ startAt: number; live: boolean }>(`/api/faceoffs/${id}/play`),
  wait: (id: string, waiting: boolean) => post<{ ok: true }>(`/api/faceoffs/${id}/wait`, { waiting }),
  decline: (id: string) => post<{ ok: true }>(`/api/faceoffs/${id}/decline`),
  guess: (id: string, body: { index: number; guess?: string; reveal?: boolean; skip?: boolean }) => post<FaceoffTurn>(`/api/faceoffs/${id}/guess`, body),
};

export const FACEOFF_SETUP_KEY = "initle:faceoff-setup";

export const minutes = (ms: number) => (ms % 60_000 === 0 ? `${ms / 60_000} min` : `${Math.round(ms / 1000)}s`);

/** Mine to play: I've been challenged (or challenged someone) and haven't played yet. */
export const myTurn = (f: FaceoffSummary, me: string) => f.status === "open" && !f.runs[me];
