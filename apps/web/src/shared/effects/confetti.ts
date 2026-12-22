import { pick } from "@initle/core/client";
import { BRAND } from "../share/brand";

const COLORS = [BRAND.blue, BRAND.pink, BRAND.yellow, BRAND.green, BRAND.cream];
const DURATION_MS = 2600;
const GRAVITY = 0.32;
const DRAG = 0.99;

type Piece = { x: number; y: number; vx: number; vy: number; w: number; h: number; rot: number; vr: number; color: string };

/** A burst of tile-shaped confetti over the page, in brand colours. Nothing for players who prefer reduced motion. */
export function confetti(opts: { count?: number; originY?: number; spread?: number } = {}) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = createOverlayCanvas();
  const c = canvas.getContext("2d");
  if (!c) return canvas.remove();
  c.scale(pixelRatio(), pixelRatio());
  const pieces = Array.from({ length: opts.count ?? 120 }, () => launchPiece((opts.originY ?? 0.35) * innerHeight, opts.spread ?? 1));
  animate(canvas, c, pieces);
}

const pixelRatio = () => Math.min(2, window.devicePixelRatio || 1);

function createOverlayCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:70";
  canvas.width = innerWidth * pixelRatio();
  canvas.height = innerHeight * pixelRatio();
  document.body.appendChild(canvas);
  return canvas;
}

function launchPiece(originY: number, spread: number): Piece {
  const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.1 * spread;
  const speed = 7 + Math.random() * 9;
  return {
    x: innerWidth / 2 + (Math.random() - 0.5) * 80,
    y: originY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    w: 8 + Math.random() * 8,
    h: 10 + Math.random() * 10,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    color: pick(COLORS),
  };
}

function animate(canvas: HTMLCanvasElement, c: CanvasRenderingContext2D, launched: Piece[]) {
  const start = performance.now();
  let pieces = launched;
  const frame = (now: number) => {
    pieces = pieces.map(movePiece);
    c.clearRect(0, 0, innerWidth, innerHeight);
    for (const piece of pieces) drawPiece(c, piece);
    if (now - start < DURATION_MS) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

function movePiece(p: Piece): Piece {
  const vy = p.vy + GRAVITY;
  const vx = p.vx * DRAG;
  return { ...p, vx, vy, x: p.x + vx, y: p.y + vy, rot: p.rot + p.vr };
}

function drawPiece(c: CanvasRenderingContext2D, p: Piece) {
  c.save();
  c.translate(p.x, p.y);
  c.rotate(p.rot);
  c.fillStyle = p.color;
  c.strokeStyle = BRAND.ink;
  c.lineWidth = 2;
  c.beginPath();
  c.roundRect(-p.w / 2, -p.h / 2, p.w, p.h, 2);
  c.fill();
  c.stroke();
  c.restore();
}
