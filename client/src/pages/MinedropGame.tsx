import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence, useAnimationControls } from "framer-motion";
import { Menu, ChevronUp, ChevronDown, Zap, X, Repeat, Pickaxe } from "lucide-react";
import "@fontsource/press-start-2p/400.css";
import "@fontsource/press-start-2p/cyrillic-400.css";
import { GameHeader } from "@/components/GameHeader";
import { apiRequest } from "@/lib/queryClient";
import { useTelegram } from "@/components/TelegramProvider";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { formatStars } from "@/lib/stars";
import { sfx } from "@/lib/sfx";
import { apiErrorText } from "@/lib/gifts";
import { BlockImg, ItemImg, ChestImg, BLOCK_INFO, PICKAXE_INFO, SYM, blockTexture, dirtTexture } from "@/components/minedrop/pixel";

interface MinedropGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

interface Block { type: number; durability: number; maxDurability: number; broken: boolean }
interface Hit { row: number; col: number; damage: number; broke: boolean; payout: number }
type MdEvent =
  | { kind: "pick"; col: number; slotRow: number; tier: number; upgraded: boolean; bookRow: number | null; hits: Hit[] }
  | { kind: "tnt"; col: number; slotRow: number; row: number; hits: Hit[] }
  | { kind: "chest"; col: number; multiplier: number };
interface SpinResult {
  topReel: number[][];
  startGrid: Block[][];
  blockGrid: Block[][];
  events: MdEvent[];
  blockWin: number;
  chestMultiplier: number;
  totalWin: number;
  scatterCount: number;
  awardedFreeSpins: number;
  freeSpinsRemaining: number;
  nextGrid: Block[][] | null;
  newBalance: number;
}

const ROWS = 6;
const COLS = 5;
const BET_AMOUNTS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const BONUS_PRICE = 100;
const EXTRA_PRICE = 3;
const FREE_SPINS = 4;
const PIXEL_FONT = "'Press Start 2P', monospace";
const clone = (g: Block[][]) => g.map((r) => r.map((b) => ({ ...b })));
const emptyInventory = () => [0, 1, 2].map(() => Array(COLS).fill(SYM.EMPTY) as number[]);
const LAYERS = [[100, 0, 0, 0, 0, 0], [55, 45, 0, 0, 0, 0], [0, 70, 30, 0, 0, 0], [0, 15, 65, 20, 0, 0], [0, 0, 15, 60, 25, 0], [0, 0, 0, 15, 60, 25]];

/** Mine shown before the first spin (the real one always comes from the server). */
function previewGrid(): Block[][] {
  return LAYERS.map((w) => Array.from({ length: COLS }, () => {
    let r = Math.random() * 100;
    let type = 0;
    for (let i = 0; i < w.length; i++) { r -= w[i]; if (r < 0) { type = i; break; } }
    const d = BLOCK_INFO[type].durability;
    return { type, durability: d, maxDurability: d, broken: false };
  }));
}

const crackStage = (b: Block) => (b.durability >= b.maxDurability ? 0 : Math.max(1, Math.ceil((1 - b.durability / b.maxDurability) * 9)));
const outline = "2px 0 #1a1a1a, -2px 0 #1a1a1a, 0 2px #1a1a1a, 0 -2px #1a1a1a, 2px 2px #1a1a1a";

type Fx =
  | { id: number; kind: "shards"; x: number; y: number; color: string; n: number }
  | { id: number; kind: "text"; x: number; y: number; text: string; big?: boolean }
  | { id: number; kind: "boom"; x: number; y: number };
type FxInput = Fx extends infer T ? (T extends Fx ? Omit<T, "id"> : never) : never;
let fxId = 0;

interface Flyer { symbol: number; x: number; y: number; rot: number; dur: number; opacity: number; scale: number }

export function MinedropGame({ balance, onBalanceChange, onBack }: MinedropGameProps) {
  const { hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const { setCurrentGame } = useAudio();

  const cell = useMemo(() => {
    const vw = Math.min(window.innerWidth, 430);
    const vh = window.innerHeight;
    return Math.max(32, Math.min(52, Math.floor(Math.min((vw - 150) / COLS, (vh - 250) / 10.8))));
  }, []);
  const slot = Math.round(cell * 0.82);

  const [betIndex, setBetIndex] = useState(3);
  const [extraChance, setExtraChance] = useState(false);
  const [autoSpin, setAutoSpin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inventory, setInventory] = useState<number[][]>(emptyInventory);
  const [glow, setGlow] = useState<string[]>([]);
  const [enchanted, setEnchanted] = useState<string[]>([]);
  const [spinNo, setSpinNo] = useState(0);
  const [grid, setGrid] = useState<Block[][]>(previewGrid);
  const [gridKey, setGridKey] = useState(0);
  const [hitKey, setHitKey] = useState<Record<string, number>>({});
  const [chests, setChests] = useState<(number | true | null)[]>(Array(COLS).fill(null));
  const [flyer, setFlyer] = useState<Flyer | null>(null);
  const [fx, setFx] = useState<Fx[]>([]);
  const [plate, setPlate] = useState<{ value: number; formula?: string }>({ value: 0 });
  const [freeSpins, setFreeSpins] = useState(0);
  const [bonusTotal, setBonusTotal] = useState(0);
  const [bigWin, setBigWin] = useState<number | null>(null);
  const [modal, setModal] = useState<null | "buy" | "info" | { intro: number } | { end: number } | { resume: number }>(null);

  const boardRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);
  const mineRef = useRef<HTMLDivElement>(null);
  const shake = useAnimationControls();
  const bonusTotalRef = useRef(0);
  const bonusGridRef = useRef<Block[][] | null>(null);
  const speed = useRef(1);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms / speed.current));

  const bet = BET_AMOUNTS[betIndex];
  const cost = extraChance ? bet * EXTRA_PRICE : bet;
  const inBonus = freeSpins > 0;

  useEffect(() => {
    setCurrentGame("minedrop");
    fetch("/api/games/minedrop/state")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.freeSpins > 0) {
          if (Array.isArray(d.grid)) { setGrid(d.grid); setGridKey((k) => k + 1); }
          setChests(Array.from({ length: COLS }, (_, c) => ((d.openedChests ?? []).includes(c) ? true : null)));
          setFreeSpins(d.freeSpins);
          setModal({ resume: d.freeSpins });
        }
      })
      .catch(() => {});
    return () => setCurrentGame("lobby");
  }, [setCurrentGame]);

  // ---------- geometry ----------
  const center = (el: HTMLElement | null | undefined) => {
    const board = boardRef.current;
    if (!el || !board) return { x: 0, y: 0 };
    const a = el.getBoundingClientRect();
    const b = board.getBoundingClientRect();
    return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 };
  };
  const slotPos = (row: number, col: number) => center(slotRefs.current[row * COLS + col]);
  const cellPos = (row: number, col: number) => center(cellRefs.current[row * COLS + col]);
  const addFx = (item: FxInput, ttl = 900) => {
    const id = ++fxId;
    setFx((list) => [...list, { ...item, id } as Fx]);
    setTimeout(() => setFx((list) => list.filter((f) => f.id !== id)), ttl);
  };
  const clearSlot = (row: number, col: number) =>
    setInventory((inv) => inv.map((r, ri) => r.map((v, ci) => (ri === row && ci === col ? SYM.EMPTY : v))));

  // ---------- one spin ----------
  const spin = useCallback(async (isBonusBuy = false) => {
    if (busy) return;
    const isFree = freeSpins > 0;
    const price = isFree ? 0 : isBonusBuy ? bet * BONUS_PRICE : cost;
    if (price > balance) {
      toast({ title: "Недостаточно звёзд", variant: "destructive" });
      setAutoSpin(false);
      return;
    }
    setBusy(true);
    setModal(null);
    speed.current = 1;
    hapticFeedback("medium");
    sfx.click();

    let result: SpinResult;
    try {
      const res = await apiRequest("POST", "/api/games/minedrop/spin", {
        bet, isFreeSpins: isFree, extraChance: !isFree && !isBonusBuy && extraChance, isBonusBuy, currency: "stars",
      });
      result = await res.json();
    } catch (error) {
      toast({ title: "Ошибка спина", description: apiErrorText(error), variant: "destructive" });
      setBusy(false);
      setAutoSpin(false);
      return;
    }

    const g = clone(result.startGrid);
    let running = 0;
    setPlate({ value: 0 });
    if (!isFree) {
      // a fresh mine drops in for every paid spin
      setChests(Array(COLS).fill(null));
      setGrid(clone(g));
      setGridKey((k) => k + 1);
      sfx.drop(0);
      await sleep(520);
    } else {
      setGrid(clone(g));
    }

    // ---- items land in the inventory, column by column ----
    setInventory(emptyInventory());
    setGlow([]);
    setEnchanted([]);
    setSpinNo((n) => n + 1);
    await sleep(100);
    let eyes = 0;
    for (let col = 0; col < COLS; col++) {
      setInventory((inv) => inv.map((row, r) => row.map((v, c) => (c === col ? result.topReel[r][col] : v))));
      const column = [0, 1, 2].map((r) => result.topReel[r][col]);
      if (column.some((s) => s !== SYM.EMPTY)) sfx.land(col);
      for (const s of column) if (s === SYM.EYE) { sfx.eye(eyes++); hapticFeedback("light"); }
      await sleep(150);
    }
    if (result.scatterCount >= 3) {
      setGlow(result.topReel.flatMap((row, r) => row.map((s, c) => (s === SYM.EYE ? `${r}-${c}` : "")).filter(Boolean)));
      sfx.magic();
      await sleep(700);
    }
    await sleep(250);

    // ---- replay the server's steps ----
    const enchantedCols = new Set<number>();
    const applyHit = (h: Hit) => {
      const b = g[h.row][h.col];
      b.durability = Math.max(0, b.durability - h.damage);
      const key = `${h.row}-${h.col}`;
      setHitKey((m) => ({ ...m, [key]: (m[key] ?? 0) + 1 }));
      const p = cellPos(h.row, h.col);
      if (h.broke) {
        b.broken = true;
        b.durability = 0;
        running += h.payout;
        addFx({ kind: "shards", x: p.x, y: p.y, color: BLOCK_INFO[b.type].color, n: 12 }, 800);
        if (h.payout > 0) addFx({ kind: "text", x: p.x, y: p.y - cell * 0.2, text: formatStars(h.payout) }, 1200);
        sfx.breakBlock();
        hapticFeedback("light");
        setPlate({ value: running });
      } else {
        addFx({ kind: "shards", x: p.x, y: p.y - cell * 0.3, color: BLOCK_INFO[b.type].color, n: 4 }, 500);
      }
      setGrid(clone(g));
    };

    for (const ev of result.events) {
      if (ev.kind === "pick") {
        const from = slotPos(ev.slotRow, ev.col);
        if (ev.bookRow !== null && !enchantedCols.has(ev.col)) {
          // the book turns every pickaxe of its column into a diamond one
          enchantedCols.add(ev.col);
          const col = ev.col;
          const bookRow = ev.bookRow;
          const pickRows = [0, 1, 2].filter((r) => result.topReel[r][col] <= SYM.DIAMOND);
          setGlow([`${bookRow}-${col}`, ...pickRows.map((r) => `${r}-${col}`)]);
          sfx.enchant();
          await sleep(420);
          setEnchanted(pickRows.map((r) => `${r}-${col}`));
          setInventory((inv) => inv.map((r, ri) => r.map((v, ci) => (ci !== col ? v : ri === bookRow ? SYM.EMPTY : pickRows.includes(ri) ? SYM.DIAMOND : v))));
          addFx({ kind: "shards", x: slotPos(bookRow, col).x, y: slotPos(bookRow, col).y, color: "#c79bff", n: 12 }, 700);
          for (const r of pickRows) addFx({ kind: "shards", x: slotPos(r, col).x, y: slotPos(r, col).y, color: "#7dfff2", n: 8 }, 700);
          await sleep(380);
          setGlow([]);
        }
        clearSlot(ev.slotRow, ev.col);
        setFlyer({ symbol: ev.tier, x: from.x, y: from.y, rot: 0, dur: 0, opacity: 1, scale: 1 });
        await sleep(20);
        if (ev.hits.length === 0) {
          const top = center(mineRef.current);
          setFlyer((f) => f && { ...f, y: top.y - cell * 3.2, x: cellPos(0, ev.col).x, opacity: 0, dur: 0.3 });
          await sleep(320);
          setFlyer(null);
          continue;
        }
        let lastRow = -1;
        for (const h of ev.hits) {
          const p = cellPos(h.row, h.col);
          const moved = h.row !== lastRow;
          lastRow = h.row;
          // wind up above the block
          setFlyer((f) => f && { ...f, x: p.x + cell * 0.38, y: p.y - cell * 0.5, rot: -70, dur: moved ? 0.2 : 0.08 });
          await sleep(moved ? 210 : 90);
          // strike
          setFlyer((f) => f && { ...f, rot: 18, dur: 0.07 });
          await sleep(70);
          sfx.dig(g[h.row][h.col].type);
          applyHit(h);
          await sleep(h.broke ? 150 : 90);
        }
        setFlyer((f) => f && { ...f, opacity: 0, scale: 0.6, dur: 0.18 });
        await sleep(180);
        setFlyer(null);
      } else if (ev.kind === "tnt") {
        const from = slotPos(ev.slotRow, ev.col);
        clearSlot(ev.slotRow, ev.col);
        const to = ev.row >= 0 ? cellPos(ev.row, ev.col) : cellPos(0, ev.col);
        setFlyer({ symbol: SYM.TNT, x: from.x, y: from.y, rot: 0, dur: 0, opacity: 1, scale: 1 });
        await sleep(20);
        setFlyer((f) => f && { ...f, x: to.x, y: to.y, dur: 0.28 });
        sfx.fuse();
        await sleep(300);
        for (let i = 0; i < 3; i++) {
          setFlyer((f) => f && { ...f, scale: 1.18, dur: 0.07 });
          await sleep(90);
          setFlyer((f) => f && { ...f, scale: 1, dur: 0.07 });
          await sleep(90);
        }
        setFlyer(null);
        sfx.explosion();
        hapticFeedback("heavy");
        addFx({ kind: "boom", x: to.x, y: to.y }, 700);
        void shake.start({ x: [0, -7, 7, -5, 5, -2, 0], y: [0, 4, -4, 3, -2, 0], transition: { duration: 0.45 } });
        for (const h of ev.hits) applyHit(h);
        await sleep(520);
      } else if (ev.kind === "chest") {
        setChests((list) => list.map((v, i) => (i === ev.col ? ev.multiplier : v)));
        sfx.chestOpen();
        await sleep(160);
        sfx.chest();
        hapticFeedback("heavy");
        const p = cellPos(ROWS - 1, ev.col);
        addFx({ kind: "text", x: p.x, y: p.y + cell * 0.6, text: `×${ev.multiplier}`, big: true }, 1500);
        await sleep(750);
      }
    }
    setGlow([]);

    // ---- total: blocks × chests (the server amount is what is paid) ----
    const finalWin = result.totalWin;
    if (result.chestMultiplier > 0 && running > 0) {
      setPlate({ value: running, formula: `${formatStars(running)} × ${result.chestMultiplier}` });
      await sleep(650);
    }
    if (Math.abs(finalWin - running) > 0.001) {
      const steps = 16;
      for (let i = 1; i <= steps; i++) {
        setPlate({ value: running + ((finalWin - running) * i) / steps });
        if (i % 3 === 0) sfx.coin();
        await sleep(40);
      }
    }
    setPlate({ value: finalWin });
    if (finalWin > 0) sfx.coin();
    onBalanceChange(result.newBalance);

    if (!isFree && finalWin >= bet * 15) {
      setBigWin(finalWin);
      sfx.bigWin();
      await sleep(2200);
      setBigWin(null);
    }

    if (isFree) {
      bonusTotalRef.current += finalWin;
      setBonusTotal(bonusTotalRef.current);
      setFreeSpins(result.freeSpinsRemaining);
      if (result.freeSpinsRemaining <= 0) {
        await sleep(600);
        sfx.bigWin();
        setModal({ end: bonusTotalRef.current });
      }
    } else if (result.awardedFreeSpins > 0) {
      bonusTotalRef.current = 0;
      bonusGridRef.current = result.nextGrid;
      setBonusTotal(0);
      setFreeSpins(result.freeSpinsRemaining);
      setAutoSpin(false);
      await sleep(400);
      sfx.bigWin();
      setModal({ intro: result.freeSpinsRemaining });
    }
    setBusy(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, freeSpins, bet, cost, balance, extraChance, hapticFeedback, toast, onBalanceChange, shake, cell]);

  // Free spins play by themselves; auto spin repeats paid spins
  useEffect(() => {
    if (busy || modal || bigWin) return;
    if (freeSpins > 0) {
      const t = setTimeout(() => void spin(false), 800);
      return () => clearTimeout(t);
    }
    if (autoSpin) {
      const t = setTimeout(() => void spin(false), 700);
      return () => clearTimeout(t);
    }
  }, [busy, modal, bigWin, freeSpins, autoSpin, spin]);

  const startBonusMine = () => {
    // the bonus mine is drawn on the first free spin; show a fresh one now
    setChests(Array(COLS).fill(null));
    setInventory(emptyInventory());
    setPlate({ value: 0 });
    if (bonusGridRef.current) {
      setGrid(clone(bonusGridRef.current));
      setGridKey((k) => k + 1);
      sfx.drop(0);
    }
  };

  const changeBet = (d: number) => {
    if (busy || inBonus) return;
    sfx.click();
    setBetIndex((i) => Math.max(0, Math.min(BET_AMOUNTS.length - 1, i + d)));
  };

  const dirt = dirtTexture();
  const grass = blockTexture(0);

  return (
    <div className="min-h-screen flex flex-col bg-[#0f0821]" data-testid="page-minedrop">
      <style>{"@keyframes md-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.18)}}.md-pulse{animation:md-pulse .6s ease-in-out infinite}"}</style>
      <GameHeader title="Шахта" balance={balance} onBack={onBack} gameType="minedrop" schemaGameType="minedrop" />

      <motion.div
        animate={shake}
        className="relative flex-1 flex flex-col overflow-hidden select-none"
        style={{ background: "linear-gradient(180deg,#5ea6f2 0%,#8cc4ff 55%,#b6dcff 100%)" }}
        onPointerDown={() => { if (busy) speed.current = 3.5; }}
      >
        <PixelClouds />

        {inBonus && (
          <div className="absolute top-2 right-2 z-20 flex flex-col items-end gap-1">
            <div className="bg-white rounded-md px-2.5 py-1 text-right shadow-[0_3px_0_#0003]">
              <div className="text-[7px] text-[#3b82c4]" style={{ fontFamily: PIXEL_FONT }}>ВЫИГРЫШ</div>
              <div className="text-[11px] text-black tabular-nums" style={{ fontFamily: PIXEL_FONT }}>{formatStars(bonusTotal)}</div>
            </div>
            <div className="flex items-center bg-white rounded-md shadow-[0_3px_0_#0003] overflow-hidden">
              <span className="px-2 text-[7px] text-black" style={{ fontFamily: PIXEL_FONT }}>СПИНЫ</span>
              <span className="px-2 py-1 bg-black text-white text-[11px]" style={{ fontFamily: PIXEL_FONT }}>{freeSpins}</span>
            </div>
          </div>
        )}

        {/* Sky part: inventory, mine and chests */}
        <div className="relative flex-1 flex items-end justify-center">
          <div ref={boardRef} className="relative pt-3" style={{ width: cell * COLS + 40 }}>
            {/* Inventory 5×3 */}
            <div
              className="mx-auto p-[5px]"
              style={{ width: slot * COLS + 10, background: "#c6c6c6", boxShadow: "inset 3px 3px 0 #fff, inset -3px -3px 0 #555, 0 0 0 2px #1c1c1c, 0 6px 0 rgba(0,0,0,.18)" }}
            >
              <div className="grid" style={{ gridTemplateColumns: `repeat(${COLS}, ${slot}px)` }}>
                {inventory.map((row, r) => row.map((symbol, c) => {
                  const key = `${r}-${c}`;
                  const lit = glow.includes(key);
                  return (
                    <div
                      key={key}
                      ref={(el) => { slotRefs.current[r * COLS + c] = el; }}
                      className="relative flex items-center justify-center"
                      style={{ width: slot, height: slot, background: lit ? "#d9b8ff" : "#8b8b8b", boxShadow: "inset 2px 2px 0 #373737, inset -2px -2px 0 #fff" }}
                    >
                      {symbol !== SYM.EMPTY && (
                        <motion.div
                          key={`${key}-${symbol}-${spinNo}`}
                          initial={enchanted.includes(key) ? { scale: 1.6, opacity: 0 } : { y: -slot * 1.2, opacity: 0 }}
                          animate={{ y: 0, scale: 1, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 520, damping: 24, opacity: { duration: 0.12 } }}
                        >
                          <div className={lit ? "md-pulse" : undefined} style={{ filter: symbol === SYM.EYE || lit ? "drop-shadow(0 0 4px #7dffe0)" : undefined }}>
                            <ItemImg symbol={symbol} size={Math.round(slot * 0.9)} />
                          </div>
                        </motion.div>
                      )}
                    </div>
                  );
                }))}
              </div>
            </div>

            {/* Mine 5×6 */}
            <div ref={mineRef} className="mx-auto mt-6" style={{ width: cell * COLS }}>
              <div className="grid" style={{ gridTemplateColumns: `repeat(${COLS}, ${cell}px)` }}>
                {grid.map((row, r) => row.map((b, c) => {
                  const k = `${r}-${c}`;
                  return (
                    <div key={`${gridKey}-${k}`} ref={(el) => { cellRefs.current[r * COLS + c] = el; }} className="relative" style={{ width: cell, height: cell }}>
                      {!b.broken && (
                        <motion.div
                          initial={{ y: -cell * (ROWS + 3), opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          transition={{ type: "spring", stiffness: 320, damping: 24, delay: (ROWS - 1 - r) * 0.05 + c * 0.012 }}
                        >
                          <motion.div key={hitKey[k] ?? 0} animate={hitKey[k] ? { scale: [1, 0.9, 1.02, 1], x: [0, -2, 2, 0] } : {}} transition={{ duration: 0.16 }}>
                            <BlockImg type={b.type} size={cell} stage={crackStage(b)} />
                          </motion.div>
                        </motion.div>
                      )}
                    </div>
                  );
                }))}
              </div>

              {/* Chests sit on the grass line */}
              <div className="grid" style={{ gridTemplateColumns: `repeat(${COLS}, ${cell}px)` }}>
                {chests.map((m, c) => (
                  <div key={c} className="relative flex items-end justify-center" style={{ height: cell * 0.9 }}>
                    <motion.div animate={m ? { y: [0, -9, 0], scale: [1, 1.12, 1] } : {}} transition={{ duration: 0.4 }}>
                      <ChestImg size={Math.round(cell * 0.86)} open={!!m} />
                    </motion.div>
                    {typeof m === "number" && (
                      <motion.div
                        initial={{ scale: 0, y: 0 }}
                        animate={{ scale: 1, y: -cell * 0.62 }}
                        className="absolute top-0 text-[10px] text-[#ffe14d] whitespace-nowrap"
                        style={{ fontFamily: PIXEL_FONT, textShadow: outline }}
                      >
                        ×{m}
                      </motion.div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Flying pickaxe / TNT */}
            {flyer && (
              <motion.div
                className="absolute z-30 pointer-events-none"
                style={{ left: 0, top: 0, originX: 0.25, originY: 0.85 }}
                initial={false}
                animate={{ x: flyer.x - slot / 2, y: flyer.y - slot / 2, rotate: flyer.rot, opacity: flyer.opacity, scale: flyer.scale }}
                transition={{ duration: flyer.dur, ease: "easeOut" }}
              >
                <ItemImg symbol={flyer.symbol} size={slot} style={{ filter: "drop-shadow(2px 3px 0 rgba(0,0,0,.25))" }} />
              </motion.div>
            )}

            {fx.map((f) => <FxView key={f.id} fx={f} cell={cell} />)}
          </div>
        </div>

        {/* Ground: grass blocks, then dirt with the win plate and the controls */}
        <div className="relative z-10">
          <div style={{ height: 22, backgroundImage: `url(${grass})`, backgroundSize: "32px 32px", imageRendering: "pixelated", boxShadow: "0 3px 0 rgba(0,0,0,.15)" }} />
          <div className="px-3 pt-2 pb-3" style={{ backgroundImage: `url(${dirt})`, backgroundSize: "48px 48px", imageRendering: "pixelated" }}>
            <div className="flex justify-center -mt-1 mb-2.5">
              <motion.div
                key={plate.formula ?? Math.round(plate.value * 100)}
                animate={{ scale: [1.08, 1] }}
                className="min-w-[140px] px-3 py-1.5 text-center text-white tabular-nums"
                style={{ fontFamily: PIXEL_FONT, fontSize: 12, background: "#8b8b8b", boxShadow: "inset 2px 2px 0 #c6c6c6, inset -2px -2px 0 #4a4a4a, 0 0 0 2px #1c1c1c", textShadow: "2px 2px 0 #3a3a3a" }}
                data-testid="text-win"
              >
                {plate.formula ?? formatStars(plate.value)}
              </motion.div>
            </div>

            {/* Controls */}
            <div className="flex items-center gap-2">
              <motion.button
                whileTap={{ scale: 0.92 }}
                onClick={() => { if (!busy && !inBonus) { sfx.click(); setModal("buy"); } }}
                disabled={busy || inBonus}
                className="w-12 h-12 shrink-0 rounded-xl flex items-center justify-center disabled:opacity-50"
                style={{ background: "#5fd3f0", boxShadow: "inset 0 -4px 0 #2a9bb8, 0 0 0 2px #10303a" }}
                data-testid="button-bonus-buy"
                aria-label="Купить бонус"
              >
                <Pickaxe className="w-6 h-6 text-[#0b2a33]" strokeWidth={2.6} />
              </motion.button>

              <div className="flex-1 min-w-0 flex items-center gap-2 rounded-2xl px-2 py-1.5" style={{ background: "#1f1f22", boxShadow: "0 0 0 2px #000, inset 0 1px 0 #3a3a3e" }}>
                <button onClick={() => setModal("info")} className="w-7 h-9 flex items-center justify-center text-white/90 shrink-0" aria-label="Правила">
                  <Menu className="w-5 h-5" />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="text-[8px] text-[#7fd4ff] font-bold uppercase">Баланс</div>
                  <div className="text-white text-[13px] font-bold tabular-nums truncate">{formatStars(balance)} ★</div>
                </div>
                <div className="flex items-center gap-0.5 shrink-0">
                  <div className="text-right">
                    <div className="text-[8px] text-[#7fd4ff] font-bold uppercase">Ставка{extraChance ? " ×3" : ""}</div>
                    <div className="text-white text-[13px] font-bold tabular-nums bg-black/40 rounded px-1.5">{formatStars(cost)}</div>
                  </div>
                  <div className="flex flex-col">
                    <button onClick={() => changeBet(1)} className="text-white/90 h-4 flex items-center" aria-label="Больше"><ChevronUp className="w-5 h-5" /></button>
                    <button onClick={() => changeBet(-1)} className="text-white/90 h-4 flex items-center" aria-label="Меньше"><ChevronDown className="w-5 h-5" /></button>
                  </div>
                </div>
              </div>

              <motion.button
                whileTap={{ scale: 0.9 }}
                onClick={() => void spin(false)}
                disabled={busy || inBonus}
                className="w-[62px] h-[62px] shrink-0 rounded-full flex items-center justify-center disabled:opacity-70"
                style={{ background: "#111", boxShadow: "0 0 0 3px #fff, 0 0 0 5px #000, 0 6px 0 5px rgba(0,0,0,.25)" }}
                data-testid="button-spin"
                aria-label="Крутить"
              >
                <motion.svg viewBox="0 0 24 24" className="w-9 h-9" animate={busy ? { rotate: 360 } : { rotate: 0 }} transition={busy ? { repeat: Infinity, duration: 0.9, ease: "linear" } : { duration: 0.2 }}>
                  <path d="M20 12a8 8 0 0 1-13.7 5.6M4 12a8 8 0 0 1 13.7-5.6" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" />
                  <path d="M18.5 2.5v4.5H14M5.5 21.5V17H10" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </motion.svg>
              </motion.button>

              <div className="flex flex-col gap-1.5 shrink-0">
                <button
                  onClick={() => { sfx.click(); setAutoSpin((v) => !v); }}
                  disabled={inBonus}
                  className={`w-8 h-8 rounded-full flex items-center justify-center ${autoSpin ? "bg-[#ffe14d] text-black" : "bg-[#1f1f22] text-white"}`}
                  style={{ boxShadow: "0 0 0 2px #000" }}
                  data-testid="button-auto"
                  aria-label="Автоигра"
                >
                  <Repeat className="w-4 h-4" />
                </button>
                <button
                  onClick={() => { if (!busy && !inBonus) { sfx.click(); setExtraChance((v) => !v); } }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center ${extraChance ? "bg-[#ffe14d] text-black" : "bg-[#1f1f22] text-white"}`}
                  style={{ boxShadow: "0 0 0 2px #000" }}
                  data-testid="button-extra"
                  aria-label="Больше шанс бонуса"
                >
                  <Zap className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Big win */}
        <AnimatePresence>
          {bigWin !== null && (
            <motion.div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-black/55" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setBigWin(null)}>
              <CoinRain />
              <motion.div initial={{ scale: 0.3, rotate: -6 }} animate={{ scale: [0.3, 1.15, 1], rotate: [-6, 3, 0] }} transition={{ duration: 0.6 }} className="text-center">
                <div className="text-[18px] text-[#ffe14d] leading-relaxed" style={{ fontFamily: PIXEL_FONT, textShadow: outline }}>БОЛЬШОЙ<br />ВЫИГРЫШ</div>
                <div className="mt-3 text-[26px] text-white" style={{ fontFamily: PIXEL_FONT, textShadow: outline }}>{formatStars(bigWin)} ★</div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Modals */}
      <AnimatePresence>
        {modal && (
          <motion.div className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div initial={{ scale: 0.85, y: 20 }} animate={{ scale: 1, y: 0 }} className="relative w-full max-w-sm">
              {(modal === "buy" || modal === "info") && (
                <button className="absolute -top-10 right-0 text-white" onClick={() => setModal(null)} aria-label="Закрыть"><X className="w-7 h-7" strokeWidth={3} /></button>
              )}

              {modal === "buy" && (
                <BonusCard
                  title="БЛОК БОНУС"
                  text={`${FREE_SPINS} бесплатных спина. Блоки сохраняются между спинами — докопайтесь до сундуков.`}
                  price={`${formatStars(bet * BONUS_PRICE)} ★`}
                  button={bet * BONUS_PRICE > balance ? "Недостаточно звёзд" : "Подтвердить"}
                  disabled={bet * BONUS_PRICE > balance}
                  onConfirm={() => void spin(true)}
                />
              )}

              {modal !== "buy" && modal !== "info" && "intro" in modal && (
                <BonusCard
                  title="БЛОК БОНУС!"
                  text={`${modal.intro} бесплатных спина. Шахта сохраняется: каждый удар приближает к сундукам.`}
                  button="Начать"
                  onConfirm={() => { sfx.click(); startBonusMine(); setModal(null); }}
                />
              )}

              {modal !== "buy" && modal !== "info" && "resume" in modal && (
                <BonusCard title="БЛОК БОНУС" text={`Незавершённый бонус. Осталось спинов: ${modal.resume}`} button="Продолжить" onConfirm={() => setModal(null)} />
              )}

              {modal !== "buy" && modal !== "info" && "end" in modal && (
                <div className="bg-white rounded-2xl p-5 text-center space-y-3">
                  <div className="text-[11px] text-[#3b82c4]" style={{ fontFamily: PIXEL_FONT }}>БОНУС ЗАВЕРШЁН</div>
                  <div className="text-[24px] text-black" style={{ fontFamily: PIXEL_FONT }}>{formatStars(modal.end)} ★</div>
                  <button
                    className="w-full h-11 rounded-lg text-white font-black"
                    style={{ background: "#5fd3f0", boxShadow: "inset 0 -4px 0 #2a9bb8" }}
                    onClick={() => { setModal(null); setChests(Array(COLS).fill(null)); setGrid(previewGrid()); setGridKey((k) => k + 1); setPlate({ value: 0 }); }}
                  >
                    Забрать
                  </button>
                </div>
              )}

              {modal === "info" && <Paytable />}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function BonusCard({ title, text, price, button, disabled, onConfirm }: { title: string; text: string; price?: string; button: string; disabled?: boolean; onConfirm: () => void }) {
  return (
    <div className="bg-white rounded-2xl overflow-hidden text-center shadow-2xl">
      <div className="relative h-24 flex items-end justify-center gap-0" style={{ background: "linear-gradient(180deg,#ffe36b,#f5c12d)" }}>
        {["×50", "×100", "×50"].map((m, i) => (
          <div key={i} className="relative flex flex-col items-center">
            <div className="text-[13px] text-white -mb-1 z-10" style={{ fontFamily: PIXEL_FONT, textShadow: outline }}>{m}</div>
            <ChestImg size={i === 1 ? 64 : 52} open={false} />
          </div>
        ))}
        <div className="absolute bottom-0 inset-x-0 h-3" style={{ backgroundImage: `url(${blockTexture(0)})`, backgroundSize: "24px 24px", imageRendering: "pixelated" }} />
      </div>
      <div className="p-4 space-y-2">
        <div className="flex justify-center gap-0.5 text-[#3b82c4]">{[0, 1, 2, 3].map((i) => <Zap key={i} className="w-4 h-4 fill-current" />)}</div>
        <div className="text-[14px] text-black" style={{ fontFamily: PIXEL_FONT }}>{title}</div>
        <p className="text-xs text-black/60 px-2">{text}</p>
        {price && <div className="text-[20px] text-black pt-1" style={{ fontFamily: PIXEL_FONT }}>{price}</div>}
        <button
          className="w-full h-11 rounded-lg text-white font-black uppercase tracking-wide disabled:opacity-50"
          style={{ background: "#5fd3f0", boxShadow: "inset 0 -4px 0 #2a9bb8" }}
          disabled={disabled}
          onClick={onConfirm}
          data-testid="button-bonus-confirm"
        >
          {button}
        </button>
      </div>
    </div>
  );
}

function FxView({ fx, cell }: { fx: Fx; cell: number }) {
  const shards = useMemo(() => (fx.kind === "shards" ? Array.from({ length: fx.n }, (_, i) => {
    const angle = (i / fx.n) * Math.PI * 2 + Math.random() * 0.6;
    const dist = cell * (0.35 + Math.random() * 0.75);
    return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist - cell * 0.4, s: Math.max(3, Math.round(cell / 9 + Math.random() * 3)) };
  }) : []), [fx, cell]);

  if (fx.kind === "text") {
    return (
      <motion.div
        className="absolute z-40 pointer-events-none whitespace-nowrap"
        style={{ left: fx.x, top: fx.y, translateX: "-50%", fontFamily: PIXEL_FONT, fontSize: fx.big ? 18 : 10, color: fx.big ? "#ffe14d" : "#fff", textShadow: outline }}
        initial={{ y: 0, opacity: 0, scale: 0.5 }}
        animate={{ y: -cell * (fx.big ? 1.4 : 1), opacity: [0, 1, 1, 0], scale: 1 }}
        transition={{ duration: fx.big ? 1.4 : 1.1 }}
      >
        {fx.text}
      </motion.div>
    );
  }
  if (fx.kind === "boom") {
    return (
      <div className="absolute z-40 pointer-events-none" style={{ left: fx.x, top: fx.y }}>
        {Array.from({ length: 9 }, (_, i) => {
          const a = (i / 9) * Math.PI * 2;
          return (
            <motion.div
              key={i}
              className="absolute"
              style={{ width: cell * 0.55, height: cell * 0.55, marginLeft: -cell * 0.27, marginTop: -cell * 0.27, background: i % 3 === 0 ? "#fff3b0" : i % 3 === 1 ? "#ffb300" : "#9e9e9e" }}
              initial={{ x: 0, y: 0, scale: 0.4, opacity: 1 }}
              animate={{ x: Math.cos(a) * cell * 1.3, y: Math.sin(a) * cell * 0.9, scale: [0.4, 1.3, 0.2], opacity: [1, 1, 0] }}
              transition={{ duration: 0.6, ease: "easeOut" }}
            />
          );
        })}
      </div>
    );
  }
  return (
    <>
      {shards.map((s, i) => (
        <motion.div
          key={i}
          className="absolute z-30 pointer-events-none"
          style={{ left: fx.x, top: fx.y, width: s.s, height: s.s, background: fx.color, boxShadow: "inset -1px -1px 0 rgba(0,0,0,.3)" }}
          initial={{ x: 0, y: 0, opacity: 1 }}
          animate={{ x: s.dx, y: [0, s.dy, s.dy + cell * 1.2], opacity: [1, 1, 0] }}
          transition={{ duration: 0.75, ease: "easeOut" }}
        />
      ))}
    </>
  );
}

function PixelClouds() {
  const clouds = [
    { top: "5%", w: 96, d: 60, delay: 0 },
    { top: "16%", w: 56, d: 44, delay: -20 },
    { top: "30%", w: 120, d: 75, delay: -40 },
    { top: "46%", w: 72, d: 52, delay: -10 },
    { top: "60%", w: 88, d: 66, delay: -33 },
  ];
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
      {clouds.map((c, i) => (
        <motion.div
          key={i}
          className="absolute"
          style={{ top: c.top, width: c.w, height: c.w * 0.22, background: "#fff", boxShadow: `${c.w * 0.25}px ${-c.w * 0.1}px 0 -${c.w * 0.02}px #fff, 0 ${c.w * 0.1}px 0 #e3f0ff` }}
          initial={{ x: "-40vw" }}
          animate={{ x: "120vw" }}
          transition={{ duration: c.d, repeat: Infinity, ease: "linear", delay: c.delay }}
        />
      ))}
    </div>
  );
}

function CoinRain() {
  const coins = useMemo(() => Array.from({ length: 24 }, () => ({ x: Math.random() * 100, d: 1 + Math.random() * 1.2, delay: Math.random() * 0.8, s: 10 + Math.random() * 10 })), []);
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none">
      {coins.map((c, i) => (
        <motion.div
          key={i}
          className="absolute top-0"
          style={{ left: `${c.x}%`, width: c.s, height: c.s, background: "#ffd23f", boxShadow: "inset -2px -2px 0 #c98f12, inset 2px 2px 0 #fff3a0" }}
          initial={{ y: -30, rotate: 0 }}
          animate={{ y: "110vh", rotate: 360 }}
          transition={{ duration: c.d, delay: c.delay, repeat: Infinity, ease: "linear" }}
        />
      ))}
    </div>
  );
}

function Paytable() {
  return (
    <div className="bg-white rounded-2xl p-4 text-black space-y-3 max-h-[75vh] overflow-y-auto">
      <div className="text-[12px]" style={{ fontFamily: PIXEL_FONT }}>КАК ИГРАТЬ</div>
      <p className="text-xs text-black/70">
        Сверху падают предметы. Кирки и TNT бьют блоки своей колонки сверху вниз. За каждый сломанный блок — его цена × ставка.
        Расчистили колонку до дна — открывается сундук со случайным множителем. Множители сундуков складываются и умножают выигрыш спина.
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {PICKAXE_INFO.map((p, i) => (
          <div key={i} className="flex items-center gap-2 bg-black/5 rounded-lg p-1.5">
            <ItemImg symbol={i} size={28} />
            <div className="text-[11px] leading-tight font-semibold">{p.name}<br /><span className="text-black/50 font-normal">{p.hits} {p.hits === 1 ? "удар" : p.hits < 5 ? "удара" : "ударов"}</span></div>
          </div>
        ))}
        <div className="flex items-center gap-2 bg-black/5 rounded-lg p-1.5 col-span-2"><ItemImg symbol={SYM.BOOK} size={28} /><div className="text-[11px] leading-tight"><b>Книга</b> в любом месте колонки делает все кирки этой колонки алмазными (5 ударов). Без кирок — ничего</div></div>
        <div className="flex items-center gap-2 bg-black/5 rounded-lg p-1.5 col-span-2"><ItemImg symbol={SYM.TNT} size={28} /><div className="text-[11px] leading-tight"><b>TNT</b> взрывает верхний блок колонки и блоки слева и справа (3 урона каждому)</div></div>
        <div className="flex items-center gap-2 bg-black/5 rounded-lg p-1.5 col-span-2"><ItemImg symbol={SYM.EYE} size={28} /><div className="text-[11px] leading-tight"><b>Глаз</b>: 3 и больше — Блок бонус, 4 бесплатных спина на одной шахте</div></div>
      </div>
      <div className="text-[10px]" style={{ fontFamily: PIXEL_FONT }}>БЛОКИ</div>
      <div className="grid grid-cols-3 gap-1.5">
        {BLOCK_INFO.map((b, i) => (
          <div key={i} className="flex flex-col items-center bg-black/5 rounded-lg p-1.5">
            <BlockImg type={i} size={30} />
            <span className="text-[10px] mt-1 font-semibold">{b.name}</span>
            <span className="text-[10px] text-[#b07a00] font-bold">×{b.payout}</span>
            <span className="text-[9px] text-black/50">прочность {b.durability}</span>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-black/50">
        Extra Chance (⚡): ставка ×3, бонус выпадает чаще. Покупка бонуса — 100 ставок. Максимальный выигрыш — 5000 ставок.
      </p>
    </div>
  );
}
