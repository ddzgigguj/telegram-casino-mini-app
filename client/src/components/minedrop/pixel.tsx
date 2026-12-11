/**
 * Original 16×16 pixel textures for the mine game.
 * Each texture is painted once on a canvas and cached as a data URL,
 * so a full mine is just a handful of <img> tags.
 */
import type { CSSProperties } from "react";

// ---------------- rules shown in the UI (match server/minedrop.ts) ----------------

export const BLOCK_INFO = [
  { name: "Земля", color: "#866043", payout: 0, durability: 1 },
  { name: "Камень", color: "#8f8f8f", payout: 0.1, durability: 2 },
  { name: "Рубин", color: "#d82020", payout: 1, durability: 4 },
  { name: "Золото", color: "#f5d32d", payout: 3, durability: 5 },
  { name: "Алмаз", color: "#4ad0cf", payout: 5, durability: 6 },
  { name: "Обсидиан", color: "#3b2a58", payout: 25, durability: 7 },
];

export const PICKAXE_INFO = [
  { name: "Деревянная", hits: 1 },
  { name: "Каменная", hits: 2 },
  { name: "Золотая", hits: 3 },
  { name: "Алмазная", hits: 5 },
];

export const SYM = { WOOD: 0, STONE: 1, GOLD: 2, DIAMOND: 3, BOOK: 4, TNT: 5, EYE: 6, EMPTY: 7 } as const;

// ---------------- painter ----------------

type Painter = (px: (x: number, y: number, c: string) => void, rnd: () => number) => void;

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const cache = new Map<string, string>();

function texture(key: string, seed: number, paint: Painter): string {
  const hit = cache.get(key);
  if (hit) return hit;
  if (typeof document === "undefined") return "";
  const c = document.createElement("canvas");
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext("2d")!;
  const px = (x: number, y: number, col: string) => {
    if (x < 0 || y < 0 || x > 15 || y > 15) return;
    ctx.fillStyle = col;
    ctx.fillRect(x, y, 1, 1);
  };
  paint(px, seeded(seed));
  const url = c.toDataURL();
  cache.set(key, url);
  return url;
}

const pick = <T,>(rnd: () => number, arr: T[]) => arr[Math.floor(rnd() * arr.length)];
const fillNoise = (px: (x: number, y: number, c: string) => void, rnd: () => number, palette: string[], y0 = 0, y1 = 16) => {
  for (let y = y0; y < y1; y++) for (let x = 0; x < 16; x++) px(x, y, pick(rnd, palette));
};

const DIRT = ["#6c4b30", "#7a5536", "#866043", "#866043", "#9b7653", "#593d29"];
const STONE = ["#7f7f7f", "#8f8f8f", "#8f8f8f", "#747474", "#9a9a9a", "#686868"];

const BLOCK_PAINTERS: Painter[] = [
  // 0 dirt with grass on top
  (px, rnd) => {
    fillNoise(px, rnd, DIRT);
    const green = ["#5b8c32", "#6aa53c", "#79c05a", "#4e7a2b"];
    for (let x = 0; x < 16; x++) {
      const depth = 3 + (rnd() < 0.45 ? 1 : 0) + (rnd() < 0.15 ? 1 : 0);
      for (let y = 0; y < depth; y++) px(x, y, y === 0 ? "#8fd16a" : pick(rnd, green));
    }
  },
  // 1 stone
  (px, rnd) => {
    fillNoise(px, rnd, STONE);
    for (let i = 0; i < 6; i++) { const x = Math.floor(rnd() * 15); const y = Math.floor(rnd() * 15); px(x, y, "#5e5e5e"); px(x + 1, y, "#5e5e5e"); }
  },
  // 2 ruby ore: stone with red clusters
  (px, rnd) => {
    fillNoise(px, rnd, STONE);
    const spots = [[2, 2], [10, 3], [5, 8], [12, 10], [3, 12], [9, 13]];
    for (const [sx, sy] of spots) {
      px(sx, sy, "#aa0f0f"); px(sx + 1, sy, "#d82020"); px(sx, sy + 1, "#d82020"); px(sx + 1, sy + 1, "#ff5a5a");
      if (rnd() < 0.6) px(sx + 2, sy + 1, "#aa0f0f");
    }
  },
  // 3 gold block
  (px, rnd) => {
    fillNoise(px, rnd, ["#fcee4b", "#f5d32d", "#f5d32d", "#e4b81c"]);
    for (let i = 0; i < 16; i++) { px(i, 0, "#fffbb0"); px(0, i, "#fffbb0"); px(i, 15, "#c98f12"); px(15, i, "#c98f12"); }
    for (let i = 2; i < 7; i++) px(i, 9 - i, "#fffde0");
    for (let i = 8; i < 14; i++) px(i, 21 - i, "#fff3a0");
  },
  // 4 diamond block
  (px, rnd) => {
    fillNoise(px, rnd, ["#64e3e1", "#4ad0cf", "#4ad0cf", "#3bbcbc"]);
    for (let i = 0; i < 16; i++) { px(i, 0, "#d2fff8"); px(0, i, "#d2fff8"); px(i, 15, "#22908f"); px(15, i, "#22908f"); }
    for (const [x, y] of [[3, 3], [4, 4], [5, 3], [10, 9], [11, 10], [12, 9], [9, 4], [5, 11]]) px(x, y, "#ffffff");
  },
  // 5 obsidian
  (px, rnd) => {
    fillNoise(px, rnd, ["#14121d", "#1d1a2b", "#1d1a2b", "#0b0a10", "#241f36"]);
    for (let i = 0; i < 9; i++) { const x = Math.floor(rnd() * 15); const y = Math.floor(rnd() * 15); px(x, y, "#3b2a58"); px(x + 1, y + (rnd() < 0.5 ? 1 : 0), "#5a3f86"); }
  },
];

export const blockTexture = (type: number) => texture(`block-${type}`, 101 + type * 17, BLOCK_PAINTERS[type] ?? BLOCK_PAINTERS[0]);

/** Crack overlay, stage 1..9 (transparent elsewhere). */
export function crackTexture(stage: number): string {
  return texture(`crack-${stage}`, 7, (px, rnd) => {
    const n = 6 + stage * 9;
    let x = 8, y = 8;
    for (let i = 0; i < n; i++) {
      px(x, y, i % 3 === 0 ? "rgba(0,0,0,.75)" : "rgba(20,20,20,.6)");
      const d = Math.floor(rnd() * 4);
      x += d === 0 ? 1 : d === 1 ? -1 : 0;
      y += d === 2 ? 1 : d === 3 ? -1 : 0;
      if (x < 1 || x > 14 || y < 1 || y > 14) { x = 3 + Math.floor(rnd() * 10); y = 3 + Math.floor(rnd() * 10); }
    }
  });
}

// ---------------- items ----------------

const PICK_COLORS = [
  { light: "#c9a06a", base: "#9c7444", dark: "#6b4b26" },
  { light: "#b5b5b5", base: "#8c8c8c", dark: "#5c5c5c" },
  { light: "#fff4a0", base: "#f5d32d", dark: "#c99a12" },
  { light: "#c9fff8", base: "#4ad0cf", dark: "#22908f" },
];

function paintPickaxe(tier: number): Painter {
  const c = PICK_COLORS[tier];
  return (px) => {
    // handle, bottom-left to the corner of the head
    for (let i = 0; i < 10; i++) {
      const x = 2 + i, y = 13 - i;
      px(x, y, "#7a5230");
      px(x + 1, y, "#4f3219");
    }
    px(1, 14, "#4f3219"); px(2, 14, "#7a5230");
    // head: arc over the top and down the right side
    const head: Array<[number, number, string]> = [];
    for (let x = 4; x <= 11; x++) { head.push([x, 2, c.light]); head.push([x, 3, c.base]); }
    for (let y = 4; y <= 11; y++) { head.push([12, y, c.base]); head.push([13, y, c.dark]); }
    head.push([12, 2, c.light], [12, 3, c.base], [13, 3, c.dark], [3, 3, c.dark], [2, 4, c.dark], [13, 12, c.dark], [12, 12, c.dark]);
    for (const [x, y, col] of head) px(x, y, col);
    px(4, 4, c.dark); px(11, 4, c.dark); px(11, 5, c.dark);
  };
}

const ITEM_PAINTERS: Record<number, Painter> = {
  [SYM.BOOK]: (px) => {
    for (let y = 2; y < 15; y++) for (let x = 2; x < 13; x++) px(x, y, y === 2 || x === 2 ? "#a46a3a" : "#7b4a24");
    for (let y = 3; y < 15; y++) { px(13, y, "#efe6cf"); px(14, y, "#d6caa8"); }
    for (const [x, y] of [[5, 5], [6, 5], [7, 5], [8, 5], [9, 5], [5, 7], [6, 7], [7, 7], [5, 9], [6, 9], [7, 9], [8, 9]]) px(x, y, "#ffd54f");
    for (const [x, y] of [[4, 3], [10, 12], [3, 11], [11, 4], [8, 11]]) px(x, y, "#e7a6ff");
  },
  [SYM.TNT]: (px) => {
    for (let y = 1; y < 16; y++) for (let x = 1; x < 15; x++) px(x, y, x % 4 === 0 ? "#b81d1d" : "#db3030");
    for (let x = 1; x < 15; x++) { px(x, 1, "#f06a6a"); px(x, 15, "#8a1414"); }
    for (let y = 6; y < 11; y++) for (let x = 1; x < 15; x++) px(x, y, "#efefef");
    // "TNT" in 3×5 letters
    const T = [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2], [1, 3], [1, 4]];
    const N = [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [1, 1], [2, 2], [2, 0], [2, 1], [2, 3], [2, 4]];
    const draw = (shape: number[][], ox: number) => shape.forEach(([x, y]) => px(ox + x, 6 + y, "#2a2a2a"));
    draw(T, 2); draw(N, 6); draw(T, 10);
    px(7, 0, "#3a3a3a"); px(8, 0, "#ff9800");
  },
  [SYM.EYE]: (px) => {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      const d = Math.hypot(x - 7.5, y - 7.5);
      if (d < 6.8) px(x, y, d < 2.3 ? "#0d3b2a" : d < 3.6 ? "#16725a" : d > 5.6 ? "#1b6f66" : "#2bb5a0");
    }
    px(5, 4, "#c8fff2"); px(6, 4, "#c8fff2"); px(5, 5, "#c8fff2"); px(9, 7, "#4ad8b8");
  },
};

export function itemTexture(symbol: number): string {
  if (symbol <= 3) return texture(`pick-${symbol}`, 1, paintPickaxe(symbol));
  const p = ITEM_PAINTERS[symbol];
  return p ? texture(`item-${symbol}`, 3, p) : "";
}

export function chestTexture(open: boolean): string {
  return texture(`chest-${open ? 1 : 0}`, 9, (px) => {
    const wood = ["#a8682a", "#9a5f24", "#b87634"];
    const top = open ? 5 : 2;
    if (open) for (let x = 1; x < 15; x++) { px(x, 1, "#6b3f12"); px(x, 2, "#8a5520"); px(x, 3, "#2a1608"); px(x, 4, "#ffd54f"); }
    for (let y = top; y < 15; y++) for (let x = 1; x < 15; x++) px(x, y, wood[(x * 7 + y * 3) % 3]);
    for (let x = 1; x < 15; x++) { px(x, top, "#d39550"); px(x, 14, "#5e3510"); if (!open) px(x, 7, "#5e3510"); }
    for (let y = top; y < 15; y++) { px(1, y, "#5e3510"); px(14, y, "#5e3510"); }
    for (const [x, y] of [[7, 6], [8, 6], [7, 7], [8, 7], [7, 8], [8, 8]]) px(x, y + (open ? 2 : 0), "#d9d9d9");
    px(7, open ? 9 : 7, "#5a5a5a"); px(8, open ? 9 : 7, "#5a5a5a");
  });
}

// ---------------- React wrappers ----------------

const pixelated: CSSProperties = { imageRendering: "pixelated", display: "block" };

export function BlockImg({ type, size, stage = 0 }: { type: number; size: number; stage?: number }) {
  return (
    <div style={{ width: size, height: size, position: "relative" }}>
      <img src={blockTexture(type)} width={size} height={size} alt="" draggable={false} style={pixelated} />
      {stage > 0 && <img src={crackTexture(Math.min(9, stage))} width={size} height={size} alt="" draggable={false} style={{ ...pixelated, position: "absolute", inset: 0 }} />}
    </div>
  );
}

export function ItemImg({ symbol, size, style }: { symbol: number; size: number; style?: CSSProperties }) {
  const src = itemTexture(symbol);
  if (!src) return null;
  return <img src={src} width={size} height={size} alt="" draggable={false} style={{ ...pixelated, ...style }} />;
}

export function ChestImg({ size, open }: { size: number; open: boolean }) {
  return <img src={chestTexture(open)} width={size} height={size} alt="" draggable={false} style={pixelated} />;
}

/** Plain dirt for the ground under the mine. */
export const dirtTexture = () => texture("dirt", 55, (px, rnd) => fillNoise(px, rnd, DIRT));
