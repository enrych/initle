import type { Award, View } from "@initle/core/client";
import { BRAND } from "./brand";
import { roomPath } from "../routing/routes";

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The player closed the share sheet. */
const isShareCancelled = (e: unknown) => e instanceof Error && e.name === "AbortError";

/** Native share sheet when available, clipboard otherwise. Returns what happened. */
export async function shareOrCopy(data: { title?: string; text: string; url?: string }): Promise<"shared" | "copied" | "failed"> {
  if (navigator.share) {
    try {
      await navigator.share(data);
      return "shared";
    } catch (e) {
      if (isShareCancelled(e)) return "failed";
      // Any other share failure: copy instead.
    }
  }
  return (await copyText(data.url ? `${data.text}\n${data.url}` : data.text)) ? "copied" : "failed";
}

export function inviteUrl(code: string): string {
  return `${location.origin}${roomPath(code)}`;
}

/** Wordle-style Daily share: one square per stage. */
export function dailyShareText(day: number, solvedStage: number | null, stages: number, streak = 0): string {
  const squares = Array.from({ length: stages }, (_, stage) => stageSquare(stage, solvedStage)).join("");
  const score = solvedStage === null ? "X" : String(solvedStage + 1);
  return `Initle #${day} · ${score}/${stages}${streak > 1 ? ` · 🔥${streak}` : ""}\n${squares}`;
}

function stageSquare(stage: number, solvedStage: number | null): string {
  if (solvedStage === null) return "🟥";
  if (stage < solvedStage) return "🟧";
  if (stage === solvedStage) return "🟩";
  return "⬛";
}

/** Share sheet when it takes files, a download otherwise. A share sheet the player closed downloads nothing. */
export async function shareImage(blob: Blob, filename: string, text: string): Promise<"shared" | "cancelled" | "downloaded"> {
  const file = new File([blob], filename, { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text });
      return "shared";
    } catch (e) {
      if (isShareCancelled(e)) return "cancelled";
      // Any other share failure: download it instead.
    }
  }
  downloadBlob(blob, filename);
  return "downloaded";
}

/** How long the download link's object URL stays valid: long enough for the browser to start the download. */
const DOWNLOAD_URL_TTL_MS = 5000;

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_TTL_MS);
}

// The podium share card: a 1080×1350 PNG drawn on a canvas.

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1350;
const DISPLAY_FONT = "'Lilita One', sans-serif";
const BODY_FONT = "Nunito, sans-serif";
const LOGO_COLORS = [BRAND.blue, BRAND.blue, BRAND.pink, BRAND.pink, BRAND.yellow, BRAND.yellow];
/** Podium places 1st, 2nd, 3rd: block height and colour. */
const PLACES = [
  { height: 300, color: "#ffd54a" },
  { height: 220, color: "#c9d1e8" },
  { height: 170, color: "#e3a06b" },
];
/** Left to right on the podium: 2nd, 1st, 3rd. */
const PODIUM_ORDER = [1, 0, 2];
const PODIUM_FLOOR_Y = 820;
const NAME_CHARS = 12;
const AWARDS_SHOWN = 3;

type Player = View["players"][number];

export async function renderPodiumCard(view: View, awards: Award[]): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const c = canvas.getContext("2d");
  if (!c) return null;
  await document.fonts?.ready;
  const playersById = new Map(view.players.map((p) => [p.id, p]));
  drawBackground(c);
  drawLogo(c);
  drawPodium(c, view.standings ?? [], playersById);
  drawAwards(c, awards.slice(0, AWARDS_SHOWN), playersById);
  drawFooter(c);
  return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

function drawBackground(c: CanvasRenderingContext2D) {
  const gradient = c.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  gradient.addColorStop(0, "#3d1b84");
  gradient.addColorStop(1, "#1a0940");
  c.fillStyle = gradient;
  c.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
}

function drawLogo(c: CanvasRenderingContext2D) {
  "INITLE".split("").forEach((letter, i) => {
    const x = 170 + i * 125;
    roundRect(c, x, 88, 105, 120, 18);
    c.fillStyle = BRAND.ink;
    c.fill();
    roundRect(c, x, 80, 105, 120, 18);
    c.fillStyle = LOGO_COLORS[i]!;
    c.fill();
    outline(c, 6);
    c.fillStyle = i >= 4 ? BRAND.ink : BRAND.white;
    c.font = `400 80px ${DISPLAY_FONT}`;
    c.textAlign = "center";
    c.fillText(letter, x + 52, 168);
  });
}

function drawPodium(c: CanvasRenderingContext2D, standings: NonNullable<View["standings"]>, playersById: Map<string, Player>) {
  c.textAlign = "center";
  PODIUM_ORDER.forEach((place, column) => {
    const row = standings[place];
    if (!row) return;
    const player = playersById.get(row.id);
    const x = 140 + column * 290;
    const { height, color } = PLACES[place]!;
    const y = PODIUM_FLOOR_Y - height;
    roundRect(c, x, y, 250, height, 24);
    c.fillStyle = color;
    c.fill();
    outline(c, 6);
    c.fillStyle = BRAND.ink;
    c.font = `400 64px ${DISPLAY_FONT}`;
    c.fillText(String(row.rank), x + 125, y + 80);
    c.font = "120px serif";
    c.fillText(player?.avatar ?? "?", x + 125, y - 40);
    c.font = `800 40px ${BODY_FONT}`;
    c.fillText((player?.name ?? "").slice(0, NAME_CHARS), x + 125, y + 140);
    c.font = `800 34px ${BODY_FONT}`;
    c.fillText(`${row.score} pts`, x + 125, y + 190);
  });
}

function drawAwards(c: CanvasRenderingContext2D, awards: Award[], playersById: Map<string, Player>) {
  c.textAlign = "left";
  awards.forEach((award, i) => {
    const player = playersById.get(award.playerId);
    const y = 920 + i * 124;
    roundRect(c, 120, y, 840, 104, 20);
    c.fillStyle = BRAND.yellow;
    c.fill();
    outline(c, 5);
    c.fillStyle = BRAND.ink;
    c.font = `400 38px ${DISPLAY_FONT}`;
    c.fillText(award.title, 156, y + 46);
    c.font = `700 30px ${BODY_FONT}`;
    c.fillText(`${player?.avatar ?? ""} ${player?.name ?? ""} · ${award.detail}`, 156, y + 86);
  });
}

function drawFooter(c: CanvasRenderingContext2D) {
  c.fillStyle = "#cdbcff";
  c.font = `800 32px ${BODY_FONT}`;
  c.textAlign = "center";
  c.fillText(`Play at ${location.host}`, CARD_WIDTH / 2, CARD_HEIGHT - 50);
}

function outline(c: CanvasRenderingContext2D, width: number) {
  c.lineWidth = width;
  c.strokeStyle = BRAND.ink;
  c.stroke();
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
