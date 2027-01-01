// A shared Daily result's link preview, drawn as an SVG: the Daily's number, a face-down "?" tile per initial (as the
// Daily's start screen shows them: the initials are never shown to who may not have played), how many names were
// found and the streak. Never a name. 1200x630, the size link previews ask for.
import lilitaOne from "./fonts/LilitaOne-Regular.ttf";
import nunitoExtraBold from "./fonts/Nunito-ExtraBold.ttf";
import { plural } from "@initle/core";
import type { SharedDailyResult } from "./daily";

export const RESULT_IMAGE_WIDTH = 1200;
export const RESULT_IMAGE_HEIGHT = 630;

/** The app's fonts, as the image is drawn with them (the app loads the same two from Google Fonts). */
export const RESULT_IMAGE_FONTS = [new Uint8Array(lilitaOne), new Uint8Array(nunitoExtraBold)];
const DISPLAY_FONT = "Lilita One";
const TEXT_FONT = "Nunito";

/** The app's colours: apps/web/src/index.css owns them (--color-*). */
const COLORS = { bg: "#2a1160", muted: "#cdbcff", cream: "#fff3d6", play: "#3f8cff", primary: "#ffc531", outline: "#160731" };
/** The background colour mixed with the play blue (30%) and the accent pink (25%). */
const BACKGROUND_TINTS = { blue: "#303690", pink: "#5f2170" };

const TILE_GAP = 24;
/** The widest the tiles may spread, so long initials still fit with a margin. */
const TILES_MAX_WIDTH = 1040;
const TILE_MAX_WIDTH = 140;
const TILE_TOP = 170;
/** Tiles tilt one way then the other, as the app's board does. */
const TILE_TILT_DEGREES = 3;

const CENTER_X = RESULT_IMAGE_WIDTH / 2;

/** The result's preview image as SVG text. `host`: the site it invites to play on. */
export function buildResultImageSvg(result: SharedDailyResult, host: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${RESULT_IMAGE_WIDTH}" height="${RESULT_IMAGE_HEIGHT}" viewBox="0 0 ${RESULT_IMAGE_WIDTH} ${RESULT_IMAGE_HEIGHT}">
${buildBackground()}
${buildShadowedText(`Initle #${result.day}`, { y: 118, size: 64, color: COLORS.cream })}
${buildFaceDownTiles(result.initialsCount)}
${buildShadowedText(`${result.count} ${plural(result.count, "name")}`, { y: 470, size: 96, color: COLORS.primary })}
${buildText(`${result.streak}-day streak`, { y: 540, size: 40, color: COLORS.cream, font: TEXT_FONT })}
${buildText(`Can you beat it? Play today's Daily at ${host}`, { y: 598, size: 30, color: COLORS.muted, font: TEXT_FONT })}
</svg>`;
}

/**
 * The app's background colour, tinted blue at the top left and pink at the bottom right, as public/og.png's glows are.
 * A linear gradient: the soft radial glows of og.png cost the Worker about three times the CPU of the rest.
 */
function buildBackground(): string {
  const stops = [
    { offset: 0, color: BACKGROUND_TINTS.blue },
    { offset: 0.5, color: COLORS.bg },
    { offset: 1, color: BACKGROUND_TINTS.pink },
  ];
  const gradient = `<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">${stops.map((stop) => `<stop offset="${stop.offset}" stop-color="${stop.color}"/>`).join("")}</linearGradient>`;
  return `<defs>${gradient}</defs><rect width="100%" height="100%" fill="url(#bg)"/>`;
}

/** The letter a face-down tile shows, as the app's face-down board does. */
const FACE_DOWN_LETTER = "?";

/** `count` face-down tiles, centred: the board as the app draws it before a game starts. */
function buildFaceDownTiles(count: number): string {
  const width = Math.min(TILE_MAX_WIDTH, (TILES_MAX_WIDTH - (count - 1) * TILE_GAP) / count);
  const height = width * 1.2;
  const left = CENTER_X - (count * width + (count - 1) * TILE_GAP) / 2;
  return Array.from({ length: count }, (_, i) => {
    const x = left + i * (width + TILE_GAP);
    const tilt = i % 2 ? TILE_TILT_DEGREES : -TILE_TILT_DEGREES;
    const radius = width * 0.2;
    const stroke = width * 0.045;
    const letterSize = width * 0.62;
    return `<g transform="rotate(${tilt} ${x + width / 2} ${TILE_TOP + height / 2})">
<rect x="${x}" y="${TILE_TOP + stroke * 2}" width="${width}" height="${height}" rx="${radius}" fill="${COLORS.outline}"/>
<rect x="${x}" y="${TILE_TOP}" width="${width}" height="${height}" rx="${radius}" fill="${COLORS.play}" stroke="${COLORS.outline}" stroke-width="${stroke}"/>
<text x="${x + width / 2}" y="${TILE_TOP + height / 2 + letterSize * 0.36}" font-family="${DISPLAY_FONT}" font-size="${letterSize}" fill="#ffffff" text-anchor="middle">${FACE_DOWN_LETTER}</text>
</g>`;
  }).join("\n");
}

type TextStyle = { y: number; size: number; color: string; font?: string };

/** A centred line of text. */
function buildText(text: string, { y, size, color, font = DISPLAY_FONT }: TextStyle): string {
  return `<text x="${CENTER_X}" y="${y}" font-family="${font}" font-weight="800" font-size="${size}" fill="${color}" text-anchor="middle">${escapeXml(text)}</text>`;
}

/** A centred display line over its own dark shadow, as the app's headings are. */
function buildShadowedText(text: string, style: TextStyle): string {
  const shadowOffset = Math.round(style.size / 12);
  return buildText(text, { ...style, y: style.y + shadowOffset, color: COLORS.outline }) + buildText(text, style);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
