/**
 * Original pixel art for the mine game (16x16 grids drawn as SVG rects).
 */
import type { ReactNode } from "react";

type Px = [number, number, number, number, string]; // x, y, w, h, color

function Sprite({ size, pixels, children }: { size: number; pixels: Px[]; children?: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" style={{ display: "block" }}>
      {pixels.map(([x, y, w, h, c], i) => <rect key={i} x={x} y={y} width={w} height={h} fill={c} />)}
      {children}
    </svg>
  );
}

// ---------------- Blocks ----------------

export const BLOCK_INFO = [
  { name: "Трава", color: "#6aa84f", payout: 0, durability: 1 },
  { name: "Земля", color: "#9c6b3c", payout: 0.1, durability: 2 },
  { name: "Камень", color: "#8d8d8d", payout: 1, durability: 4 },
  { name: "Рубин", color: "#d23b3b", payout: 3, durability: 5 },
  { name: "Золото", color: "#f6c32b", payout: 5, durability: 6 },
  { name: "Алмаз", color: "#3fd6e0", payout: 25, durability: 7 },
];

const speck = (c: string, pts: Array<[number, number]>, s = 2): Px[] => pts.map(([x, y]) => [x, y, s, s, c]);

function blockPixels(type: number): Px[] {
  const bevel = (base: string, light: string, dark: string): Px[] => [
    [0, 0, 16, 16, base], [0, 0, 16, 1, light], [0, 0, 1, 16, light], [0, 15, 16, 1, dark], [15, 0, 1, 16, dark],
  ];
  switch (type) {
    case 0:
      return [
        ...bevel("#9c6b3c", "#b98656", "#6e4a28"),
        [0, 0, 16, 4, "#6aa84f"], [0, 0, 16, 1, "#8fd16a"], [0, 4, 3, 1, "#6aa84f"], [6, 4, 2, 2, "#6aa84f"], [12, 4, 3, 1, "#6aa84f"],
        ...speck("#7d5530", [[3, 8], [10, 10], [6, 12], [12, 7]]),
      ];
    case 1:
      return [...bevel("#9c6b3c", "#b98656", "#6e4a28"), ...speck("#7d5530", [[2, 3], [9, 2], [5, 8], [12, 9], [3, 12], [10, 13]], 3)];
    case 2:
      return [...bevel("#8d8d8d", "#b0b0b0", "#5e5e5e"), ...speck("#707070", [[2, 2], [10, 4], [5, 9], [12, 11], [2, 12]], 3)];
    case 3:
      return [
        ...bevel("#8d8d8d", "#b0b0b0", "#5e5e5e"),
        ...speck("#b01e1e", [[2, 2], [10, 3], [5, 8], [11, 10], [3, 12]], 3),
        ...speck("#ff6b6b", [[3, 3], [11, 4], [6, 9], [12, 11], [4, 13]], 1),
      ];
    case 4:
      return [
        ...bevel("#f6c32b", "#ffe27a", "#b88a10"),
        ...speck("#d9a01b", [[2, 2], [10, 3], [5, 9], [11, 10]], 4),
        ...speck("#fff3b0", [[3, 3], [11, 4], [6, 10]], 1),
      ];
    default:
      return [
        ...bevel("#3fd6e0", "#a6f3f8", "#1c8f9a"),
        ...speck("#21aebb", [[2, 2], [10, 3], [5, 9], [11, 10]], 4),
        ...speck("#e6feff", [[3, 3], [11, 4], [6, 10]], 1),
      ];
  }
}

export function BlockSprite({ type, size, damage = 0 }: { type: number; size: number; damage?: number }) {
  return (
    <Sprite size={size} pixels={blockPixels(type)}>
      {damage > 0.05 && <path d="M3 2 L6 5 L5 8 L8 10" stroke="#1b1b1b" strokeWidth="0.8" fill="none" />}
      {damage > 0.35 && <path d="M13 3 L10 6 L12 9 L9 13" stroke="#1b1b1b" strokeWidth="0.8" fill="none" />}
      {damage > 0.6 && <path d="M2 12 L5 11 L7 14 M14 12 L11 12 L10 15 M7 1 L8 4" stroke="#1b1b1b" strokeWidth="0.8" fill="none" />}
    </Sprite>
  );
}

// ---------------- Items ----------------

export const PICKAXE_INFO = [
  { name: "Деревянная кирка", head: "#a0703a", light: "#c99a5e", hits: 1 },
  { name: "Каменная кирка", head: "#8a8a8a", light: "#bdbdbd", hits: 2 },
  { name: "Золотая кирка", head: "#f6c32b", light: "#fff0a0", hits: 3 },
  { name: "Алмазная кирка", head: "#3fd6e0", light: "#c4fbff", hits: 5 },
];

export function PickaxeSprite({ tier, size }: { tier: number; size: number }) {
  const p = PICKAXE_INFO[tier] ?? PICKAXE_INFO[0];
  const handle = "#6b4423";
  return (
    <Sprite
      size={size}
      pixels={[
        // handle (diagonal)
        [2, 12, 2, 2, handle], [4, 10, 2, 2, handle], [6, 8, 2, 2, handle], [8, 6, 2, 2, "#8a5a2e"],
        [3, 13, 1, 1, "#3d2612"], [5, 11, 1, 1, "#3d2612"], [7, 9, 1, 1, "#3d2612"],
        // head (arc)
        [5, 2, 6, 2, p.head], [11, 3, 2, 2, p.head], [12, 5, 2, 4, p.head], [3, 3, 2, 2, p.head], [13, 9, 1, 2, p.head], [2, 4, 1, 1, p.head],
        [6, 2, 4, 1, p.light], [12, 5, 1, 3, p.light], [9, 4, 3, 3, p.head],
      ]}
    />
  );
}

export function TntSprite({ size }: { size: number }) {
  return (
    <Sprite
      size={size}
      pixels={[
        [1, 2, 14, 13, "#c62828"], [1, 2, 14, 1, "#ef5350"], [1, 14, 14, 1, "#8e1c1c"],
        [4, 2, 1, 13, "#e53935"], [8, 2, 1, 13, "#e53935"], [12, 2, 1, 13, "#e53935"],
        [1, 6, 14, 5, "#f5f5f5"], [7, 0, 2, 2, "#4a4a4a"], [8, 0, 1, 1, "#ff9800"],
      ]}
    >
      <text x="8" y="10.2" textAnchor="middle" fontSize="4.2" fontWeight="900" fontFamily="monospace" fill="#c62828">TNT</text>
    </Sprite>
  );
}

export function BookSprite({ size }: { size: number }) {
  return (
    <Sprite
      size={size}
      pixels={[
        [2, 2, 11, 13, "#5b2a86"], [3, 3, 9, 11, "#7b3fb0"], [12, 3, 2, 12, "#e9e3d4"], [12, 3, 2, 1, "#ffffff"],
        [5, 6, 5, 1, "#ffd54f"], [6, 8, 3, 1, "#ffd54f"], [5, 10, 5, 1, "#ffd54f"],
        [3, 3, 1, 1, "#d39cff"], [10, 12, 1, 1, "#d39cff"],
      ]}
    />
  );
}

/** Scatter: three of them start the bonus mode. */
export function CrystalSprite({ size }: { size: number }) {
  return (
    <Sprite
      size={size}
      pixels={[
        [7, 1, 2, 2, "#e1b3ff"], [6, 3, 4, 2, "#b36bff"], [5, 5, 6, 3, "#9a40ff"], [4, 8, 8, 3, "#7a22e0"], [5, 11, 6, 2, "#5a12b0"], [7, 13, 2, 2, "#3e0a80"],
        [7, 4, 1, 6, "#f3dcff"], [6, 6, 1, 2, "#f3dcff"],
      ]}
    />
  );
}

export function ItemSprite({ symbol, size }: { symbol: number; size: number }) {
  if (symbol <= 3) return <PickaxeSprite tier={symbol} size={size} />;
  if (symbol === 4) return <BookSprite size={size} />;
  if (symbol === 5) return <TntSprite size={size} />;
  if (symbol === 6) return <CrystalSprite size={size} />;
  return null;
}

export function ChestSprite({ size, open }: { size: number; open: boolean }) {
  const wood = open ? "#c98a3a" : "#a8682a";
  return (
    <Sprite
      size={size}
      pixels={open ? [
        [1, 2, 14, 4, "#7a4a18"], [2, 3, 12, 2, "#2a1a08"],
        [1, 7, 14, 8, wood], [1, 7, 14, 1, "#e0a65a"], [1, 14, 14, 1, "#5e3510"], [1, 10, 14, 1, "#5e3510"],
        [7, 9, 2, 3, "#d9d9d9"], [3, 6, 10, 1, "#ffe17a"],
      ] : [
        [1, 3, 14, 12, wood], [1, 3, 14, 1, "#d39550"], [1, 14, 14, 1, "#5e3510"], [1, 8, 14, 1, "#5e3510"],
        [0, 7, 16, 1, "#5e3510"], [7, 7, 2, 3, "#d9d9d9"], [7, 8, 2, 1, "#7a7a7a"],
      ]}
    />
  );
}
