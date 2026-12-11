/**
 * MineDrop engine (rules of the original game, see the design guide):
 * - top panel 5×3: pickaxes (wood 1, stone 2, gold 3, diamond 5 hits), Spellbook, TNT, Eye, empty;
 * - mine 5×6: dirt 1/0×, stone 2/0.1×, ruby 4/1×, gold 5/3×, diamond 6/5×, obsidian 7/25×;
 * - a pickaxe hits the top block of its column, spare hits carry on downward;
 * - a Spellbook anywhere in a column turns every pickaxe of that column into a diamond one (5 hits);
 *   a column without pickaxes gets nothing from it;
 * - TNT damages the top block of its column and the blocks left and right of it;
 * - a fully cleared column opens its chest with a random multiplier;
 * - 3+ Eyes start the Block Bonus: 4 free spins, damage is kept between them;
 * - max win 5000× bet.
 * The resolver records every step so the client only replays it.
 */

export type Rng = () => number;

export const MD_ROWS = 6;
export const MD_COLS = 5;
export const MD_BLOCK_DURABILITY = [1, 2, 4, 5, 6, 7];
export const MD_BLOCK_PAYOUT = [0, 0.1, 1, 3, 5, 25];
export const MD_PICKAXE_HITS = [1, 2, 3, 5];
export const MD_SYMBOL = { WOOD: 0, STONE: 1, GOLD: 2, DIAMOND: 3, BOOK: 4, TNT: 5, EYE: 6, EMPTY: 7 } as const;
export const MD_FREE_SPINS = 4;
export const MD_BONUS_PRICE = 100;
export const MD_EXTRA_CHANCE_PRICE = 3;
export const MD_MAX_WIN = 5000;
export const MD_TNT_DAMAGE = 3;

export interface MdBlock { type: number; durability: number; maxDurability: number; broken: boolean }
export type MdGrid = MdBlock[][];

export interface MdHit { row: number; col: number; damage: number; broke: boolean; payout: number }
export type MdEvent =
  | { kind: "pick"; col: number; slotRow: number; tier: number; upgraded: boolean; bookRow: number | null; hits: MdHit[] }
  | { kind: "tnt"; col: number; slotRow: number; row: number; hits: MdHit[] }
  | { kind: "chest"; col: number; multiplier: number };

export interface MdSpin {
  topReel: number[][];
  startGrid: MdGrid;
  blockGrid: MdGrid;
  events: MdEvent[];
  blockWin: number;
  chestMultiplier: number;
  totalWin: number;
  scatterCount: number;
  openedChests: number[];
}

// Each layer is mostly one material, with a little of the next ones mixed in
const LAYER_WEIGHTS: number[][] = [
  [100, 0, 0, 0, 0, 0],
  [55, 45, 0, 0, 0, 0],
  [0, 70, 30, 0, 0, 0],
  [0, 15, 65, 20, 0, 0],
  [0, 0, 15, 60, 25, 0],
  [0, 0, 0, 15, 60, 25],
];

const CHEST_TABLE: Array<[number, number]> = [
  [2, 48], [3, 26], [5, 14], [10, 8], [20, 3], [50, 0.8], [100, 0.25],
];

function weighted<T>(rng: Rng, items: Array<[T, number]>): T {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let r = rng() * total;
  for (const [v, w] of items) { r -= w; if (r < 0) return v; }
  return items[items.length - 1][0];
}

export function mdBlock(type: number): MdBlock {
  return { type, durability: MD_BLOCK_DURABILITY[type], maxDurability: MD_BLOCK_DURABILITY[type], broken: false };
}

export function generateMdGrid(rng: Rng): MdGrid {
  return LAYER_WEIGHTS.map((w) => Array.from({ length: MD_COLS }, () => mdBlock(weighted(rng, w.map((x, i) => [i, x] as [number, number])))));
}

export const cloneMdGrid = (g: MdGrid): MdGrid => g.map((r) => r.map((b) => ({ ...b })));

export interface MdReelOptions { eyeChance: number; weak: boolean; forceEyes: boolean; freeSpin?: boolean }

/** Free spins dig on the mine of the spin that started the bonus, so they get a few more empty cells. */
export const MD_FREE_SPIN_EMPTY = 67;

/** Symbol odds for one cell of the top panel. */
function rollSymbol(rng: Rng, o: MdReelOptions): number {
  const r = rng();
  if (r < o.eyeChance) return MD_SYMBOL.EYE;
  const x = (r - o.eyeChance) / (1 - o.eyeChance);
  if (o.weak) return x < 0.62 ? MD_SYMBOL.EMPTY : x < 0.9 ? MD_SYMBOL.WOOD : MD_SYMBOL.STONE;
  return weighted(rng, [
    [MD_SYMBOL.EMPTY, o.freeSpin ? MD_FREE_SPIN_EMPTY : 44.5], [MD_SYMBOL.WOOD, 21], [MD_SYMBOL.STONE, 16], [MD_SYMBOL.GOLD, 9.5],
    [MD_SYMBOL.DIAMOND, 3.5], [MD_SYMBOL.BOOK, 2], [MD_SYMBOL.TNT, 5],
  ]);
}

export function rollTopReel(rng: Rng, o: MdReelOptions): number[][] {
  const reel = [0, 1, 2].map(() => Array.from({ length: MD_COLS }, () => rollSymbol(rng, o)));
  if (o.forceEyes) {
    const cols = [0, 1, 2, 3, 4].sort(() => rng() - 0.5).slice(0, 3);
    for (const c of cols) reel[Math.floor(rng() * 3)][c] = MD_SYMBOL.EYE;
  }
  return reel;
}

/** Resolve one spin on a grid (mutates a copy). */
export function resolveMdSpin(rng: Rng, grid: MdGrid, topReel: number[][], opened: number[], bet: number): MdSpin {
  const startGrid = cloneMdGrid(grid);
  const g = cloneMdGrid(grid);
  const events: MdEvent[] = [];
  let blockWin = 0;

  const damage = (row: number, col: number, amount: number): MdHit => {
    const b = g[row][col];
    const dealt = Math.min(amount, b.durability);
    b.durability -= dealt;
    let payout = 0;
    if (b.durability <= 0) {
      b.broken = true;
      b.durability = 0;
      payout = MD_BLOCK_PAYOUT[b.type] * bet;
      blockWin += payout;
    }
    return { row, col, damage: dealt, broke: b.broken, payout };
  };
  const topRow = (col: number) => g.findIndex((r) => !r[col].broken);

  for (let col = 0; col < MD_COLS; col++) {
    const bookIndex = [0, 1, 2].find((r) => topReel[r][col] === MD_SYMBOL.BOOK);
    const bookRow = bookIndex === undefined ? null : bookIndex;
    for (let slotRow = 0; slotRow < 3; slotRow++) {
      const s = topReel[slotRow][col];
      if (s <= MD_SYMBOL.DIAMOND) {
        const upgraded = bookRow !== null && s !== MD_SYMBOL.DIAMOND;
        const tier = bookRow !== null ? MD_SYMBOL.DIAMOND : s;
        let hits = MD_PICKAXE_HITS[tier];
        const list: MdHit[] = [];
        while (hits > 0) {
          const row = topRow(col);
          if (row < 0) break;
          // one hit at a time, the way the pickaxe swings
          list.push(damage(row, col, 1));
          hits--;
        }
        events.push({ kind: "pick", col, slotRow, tier, upgraded, bookRow, hits: list });
      } else if (s === MD_SYMBOL.TNT) {
        const row = topRow(col);
        if (row < 0) { events.push({ kind: "tnt", col, slotRow, row: -1, hits: [] }); continue; }
        const list: MdHit[] = [damage(row, col, MD_TNT_DAMAGE)];
        for (const c of [col - 1, col + 1]) {
          if (c >= 0 && c < MD_COLS && !g[row][c].broken) list.push(damage(row, c, MD_TNT_DAMAGE));
        }
        events.push({ kind: "tnt", col, slotRow, row, hits: list });
      }
    }
  }

  // Chests for columns cleared to the bottom (each chest opens once per mine)
  const openedNow: number[] = [];
  for (let col = 0; col < MD_COLS; col++) {
    if (opened.includes(col)) continue;
    if (g.every((r) => r[col].broken)) {
      const multiplier = weighted(rng, CHEST_TABLE);
      events.push({ kind: "chest", col, multiplier });
      openedNow.push(col);
    }
  }
  const chestMultiplier = events.reduce((sum, e) => sum + (e.kind === "chest" ? e.multiplier : 0), 0);
  let totalWin = blockWin * (chestMultiplier > 0 ? chestMultiplier : 1);
  totalWin = Math.min(totalWin, bet * MD_MAX_WIN);
  const scatterCount = topReel.flat().filter((s) => s === MD_SYMBOL.EYE).length;

  return { topReel, startGrid, blockGrid: g, events, blockWin, chestMultiplier, totalWin, scatterCount, openedChests: [...opened, ...openedNow] };
}
