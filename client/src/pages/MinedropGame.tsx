import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence, useAnimationControls } from "framer-motion";
import { Info, Minus, Plus, RotateCw, Zap, X, Repeat, ShoppingCart } from "lucide-react";
import { GameHeader } from "@/components/GameHeader";
import { apiRequest } from "@/lib/queryClient";
import { useTelegram } from "@/components/TelegramProvider";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { formatStars } from "@/lib/stars";
import { sfx } from "@/lib/sfx";
import { apiErrorText } from "@/lib/gifts";
import { BlockSprite, ItemSprite, ChestSprite, BLOCK_INFO, PICKAXE_INFO, BookSprite, TntSprite, CrystalSprite } from "@/components/minedrop/pixel";

interface MinedropGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

interface Block { type: number; durability: number; maxDurability: number; broken: boolean }
interface BrokenBlock { row: number; col: number; payout: number; blockType: number }
interface SpinResult {
  topReel: number[][];
  startGrid: Block[][];
  blockGrid: Block[][];
  totalWin: number;
  brokenBlocks: BrokenBlock[];
  chestMultipliers: { col: number; multiplier: number }[];
  scatterCount: number;
  awardedFreeSpins: number;
  freeSpinsRemaining: number;
  newBalance: number;
}

const ROWS = 6;
const COLS = 5;
const EMPTY = 7;
const BET_AMOUNTS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const BONUS_PRICE = 100; // × bet
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clone = (g: Block[][]) => g.map((r) => r.map((b) => ({ ...b })));
const emptyInventory = () => [0, 1, 2].map(() => Array(COLS).fill(EMPTY) as number[]);

function randomGrid(): Block[][] {
  return Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => {
    const r = Math.random();
    const type = r < 0.25 ? 0 : r < 0.5 ? 1 : r < 0.7 ? 2 : r < 0.85 ? 3 : r < 0.95 ? 4 : 5;
    return { type, durability: BLOCK_INFO[type].durability, maxDurability: BLOCK_INFO[type].durability, broken: false };
  }));
}

type Fx =
  | { id: number; kind: "shards"; x: number; y: number; color: string }
  | { id: number; kind: "text"; x: number; y: number; text: string; big?: boolean }
  | { id: number; kind: "boom"; x: number; y: number };

let fxId = 0;
type FxInput = Fx extends infer T ? (T extends Fx ? Omit<T, "id"> : never) : never;

export function MinedropGame({ balance, onBalanceChange, onBack }: MinedropGameProps) {
  const { hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const { setCurrentGame } = useAudio();

  const cell = useMemo(() => Math.max(40, Math.min(54, Math.floor((Math.min(window.innerWidth, 430) - 56) / COLS))), []);
  const slot = Math.round(cell * 0.86);

  const [betIndex, setBetIndex] = useState(3);
  const [extraChance, setExtraChance] = useState(false);
  const [autoSpin, setAutoSpin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [inventory, setInventory] = useState<number[][]>(emptyInventory);
  const [grid, setGrid] = useState<Block[][]>(randomGrid);
  const [gridKey, setGridKey] = useState(0);
  const [chests, setChests] = useState<(number | null)[]>(Array(COLS).fill(null));
  const [activeCol, setActiveCol] = useState<number | null>(null);
  const [hitCell, setHitCell] = useState<string | null>(null);
  const [glowSlot, setGlowSlot] = useState<string | null>(null);
  const [flyer, setFlyer] = useState<{ symbol: number; x: number; y: number; swing: number } | null>(null);
  const [fx, setFx] = useState<Fx[]>([]);
  const [displayWin, setDisplayWin] = useState(0);
  const [freeSpins, setFreeSpins] = useState(0);
  const [bonusTotal, setBonusTotal] = useState(0);
  const [modal, setModal] = useState<null | "buy" | "info" | { intro: number } | { end: number } | { resume: number }>(null);

  const boardRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);
  const shake = useAnimationControls();
  const bonusTotalRef = useRef(0);

  const bet = BET_AMOUNTS[betIndex];
  const cost = extraChance ? bet * 3 : bet;
  const inBonus = freeSpins > 0;

  useEffect(() => {
    setCurrentGame("minedrop");
    fetch("/api/games/free-spins")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const fs = d?.minedrop_freespins;
        if (fs && fs.remaining > 0) {
          setFreeSpins(fs.remaining);
          setModal({ resume: fs.remaining });
        }
      })
      .catch(() => {});
    return () => setCurrentGame("lobby");
  }, [setCurrentGame]);

  // ---------- geometry helpers ----------
  const center = (el: HTMLElement | null | undefined) => {
    const board = boardRef.current;
    if (!el || !board) return { x: 0, y: 0 };
    const a = el.getBoundingClientRect();
    const b = board.getBoundingClientRect();
    return { x: a.left - b.left + a.width / 2, y: a.top - b.top + a.height / 2 };
  };
  const addFx = (item: FxInput, ttl = 900) => {
    const id = ++fxId;
    setFx((list) => [...list, { ...item, id } as Fx]);
    setTimeout(() => setFx((list) => list.filter((f) => f.id !== id)), ttl);
  };

  // ---------- the spin ----------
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
    hapticFeedback("medium");
    sfx.click();

    let result: SpinResult;
    try {
      const res = await apiRequest("POST", "/api/games/minedrop/spin", { bet, isFreeSpins: isFree, extraChance: !isFree && extraChance, isBonusBuy, currency: "stars" });
      result = await res.json();
    } catch (error) {
      toast({ title: "Ошибка спина", description: apiErrorText(error), variant: "destructive" });
      setBusy(false);
      setAutoSpin(false);
      return;
    }

    const startWin = isFree ? bonusTotalRef.current : 0;
    let running = 0;
    setDisplayWin(startWin);
    setChests(Array(COLS).fill(null));

    // New layer of blocks for a paid spin; in the bonus mode the grid stays
    let g = clone(result.startGrid);
    if (!isFree) {
      setGrid(clone(g));
      setGridKey((k) => k + 1);
      await sleep(450);
    }

    // Items fall into the inventory, column by column
    setInventory(emptyInventory());
    await sleep(120);
    for (let col = 0; col < COLS; col++) {
      setInventory((inv) => inv.map((row, r) => row.map((v, c) => (c === col ? result.topReel[r][col] : v))));
      if ([0, 1, 2].some((r) => result.topReel[r][col] !== EMPTY)) sfx.drop(col);
      if ([0, 1, 2].some((r) => result.topReel[r][col] === 6)) { sfx.magic(); hapticFeedback("light"); }
      await sleep(140);
    }
    await sleep(300);

    let ptr = 0;
    const takeBroken = (row: number, col: number): number => {
      const exact = result.brokenBlocks[ptr];
      if (exact && exact.row === row && exact.col === col) { ptr++; return exact.payout; }
      const found = result.brokenBlocks.find((b) => b.row === row && b.col === col);
      return found?.payout ?? 0;
    };
    const breakAt = (row: number, col: number) => {
      const b = g[row][col];
      b.broken = true;
      b.durability = 0;
      const payout = takeBroken(row, col);
      running += payout;
      const p = center(cellRefs.current[row * COLS + col]);
      addFx({ kind: "shards", x: p.x, y: p.y, color: BLOCK_INFO[b.type].color }, 800);
      if (payout > 0) addFx({ kind: "text", x: p.x, y: p.y, text: `+${formatStars(payout)}` }, 1100);
      setDisplayWin(startWin + running);
      setGrid(clone(g));
    };
    const topRow = (col: number) => g.findIndex((r) => !r[col].broken);

    for (let col = 0; col < COLS; col++) {
      const column = [0, 1, 2].map((r) => result.topReel[r][col]);
      const pickRows = [0, 1, 2].filter((r) => column[r] <= 3);
      const hasBook = column.includes(4);
      const tntRow = column.indexOf(5);
      if (pickRows.length === 0 && tntRow < 0) continue;
      setActiveCol(col);

      if (hasBook) {
        setGlowSlot(`${column.indexOf(4)}-${col}`);
        sfx.magic();
        await sleep(350);
      }

      if (tntRow >= 0) {
        const row = topRow(col);
        if (row >= 0) {
          const from = center(slotRefs.current[tntRow * COLS + col]);
          const to = center(cellRefs.current[row * COLS + col]);
          setFlyer({ symbol: 5, ...from, swing: 0 });
          setInventory((inv) => inv.map((rw, ri) => rw.map((v, ci) => (ri === tntRow && ci === col ? EMPTY : v))));
          await sleep(30);
          setFlyer({ symbol: 5, ...to, swing: 0 });
          sfx.fuse();
          await sleep(480);
          setFlyer(null);
          sfx.explosion();
          hapticFeedback("heavy");
          addFx({ kind: "boom", x: to.x, y: to.y }, 700);
          void shake.start({ x: [0, -8, 8, -6, 6, -3, 0], y: [0, 4, -4, 3, -2, 0], transition: { duration: 0.45 } });
          breakAt(row, col);
          if (col > 0 && !g[row][col - 1].broken) breakAt(row, col - 1);
          if (col < COLS - 1 && !g[row][col + 1].broken) breakAt(row, col + 1);
          await sleep(450);
        }
      }

      for (const r of pickRows) {
        let hits = hasBook ? 5 : PICKAXE_INFO[column[r]].hits;
        if (topRow(col) < 0) break;
        const from = center(slotRefs.current[r * COLS + col]);
        setFlyer({ symbol: column[r], ...from, swing: 0 });
        setInventory((inv) => inv.map((rw, ri) => rw.map((v, ci) => (ri === r && ci === col ? EMPTY : v))));
        await sleep(30);
        let swing = 0;
        while (hits > 0) {
          const row = topRow(col);
          if (row < 0) break;
          const to = center(cellRefs.current[row * COLS + col]);
          setFlyer({ symbol: column[r], x: to.x + cell * 0.25, y: to.y - cell * 0.45, swing: ++swing });
          await sleep(swing === 1 ? 260 : 120);
          const b = g[row][col];
          b.durability -= 1;
          hits -= 1;
          setHitCell(`${row}-${col}-${swing}`);
          sfx.hit();
          if (b.durability <= 0) {
            sfx.breakBlock();
            hapticFeedback("light");
            breakAt(row, col);
          } else {
            setGrid(clone(g));
          }
          await sleep(110);
        }
        setFlyer(null);
        await sleep(80);
      }
      setGlowSlot(null);

      const chest = result.chestMultipliers.find((c) => c.col === col);
      if (chest) {
        setChests((list) => list.map((v, i) => (i === col ? chest.multiplier : v)));
        sfx.chest();
        hapticFeedback("heavy");
        const p = center(cellRefs.current[(ROWS - 1) * COLS + col]);
        addFx({ kind: "text", x: p.x, y: p.y + cell, text: `×${chest.multiplier}`, big: true }, 1400);
        await sleep(650);
      }
    }
    setActiveCol(null);
    setGrid(clone(result.blockGrid));

    // The server amount is what is paid (chest multipliers and limits included)
    const finalWin = result.totalWin;
    if (finalWin !== running) {
      const steps = 14;
      for (let i = 1; i <= steps; i++) {
        setDisplayWin(startWin + running + ((finalWin - running) * i) / steps);
        if (i % 3 === 0) sfx.coin();
        await sleep(45);
      }
    }
    setDisplayWin(startWin + finalWin);
    if (finalWin >= bet * 10) sfx.bigWin(); else if (finalWin > 0) sfx.coin();

    onBalanceChange(result.newBalance);

    if (isFree) {
      bonusTotalRef.current += finalWin;
      setBonusTotal(bonusTotalRef.current);
      setFreeSpins(result.freeSpinsRemaining);
      if (result.freeSpinsRemaining <= 0) {
        await sleep(700);
        setModal({ end: bonusTotalRef.current });
        sfx.bigWin();
      }
    } else if (result.awardedFreeSpins > 0) {
      bonusTotalRef.current = 0;
      setBonusTotal(0);
      setFreeSpins(result.freeSpinsRemaining);
      setAutoSpin(false);
      await sleep(500);
      sfx.bigWin();
      setModal({ intro: result.freeSpinsRemaining });
    }
    setBusy(false);
  }, [busy, freeSpins, bet, cost, balance, extraChance, hapticFeedback, toast, onBalanceChange, shake, cell]);

  // Free spins play by themselves; auto spin repeats paid spins
  useEffect(() => {
    if (busy || modal) return;
    if (freeSpins > 0) {
      const t = setTimeout(() => void spin(false), 700);
      return () => clearTimeout(t);
    }
    if (autoSpin) {
      const t = setTimeout(() => void spin(false), 650);
      return () => clearTimeout(t);
    }
  }, [busy, modal, freeSpins, autoSpin, spin]);

  const changeBet = (d: number) => {
    if (busy || inBonus) return;
    sfx.click();
    setBetIndex((i) => Math.max(0, Math.min(BET_AMOUNTS.length - 1, i + d)));
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0f0821]" data-testid="page-minedrop">
      <GameHeader title="Шахта" balance={balance} onBack={onBack} gameType="minedrop" schemaGameType="minedrop" />

      {/* Scene */}
      <motion.div animate={shake} className="relative flex-1 overflow-hidden" style={{ background: "radial-gradient(90% 60% at 50% 20%, #2b5fa8 0%, #1b2a6b 40%, #120a2b 100%)" }}>
        <CaveGlow />
        {inBonus && (
          <div className="absolute top-2 inset-x-0 flex justify-center z-20">
            <div className="px-3 py-1 rounded-md bg-[#3b1d6e]/90 border-2 border-[#b36bff] text-white text-xs font-black tracking-wide shadow-lg">
              БОНУС • осталось прокрутов: {freeSpins} • выигрыш {formatStars(bonusTotal)} ★
            </div>
          </div>
        )}

        <div ref={boardRef} className="relative mx-auto pt-9 pb-3" style={{ width: cell * COLS + 24 }}>
          {/* Inventory */}
          <div className="mx-auto p-1.5 rounded-sm" style={{ width: cell * COLS + 12, background: "#3a2470", boxShadow: "inset 3px 3px 0 #8a68ff, inset -3px -3px 0 #1b0f3a, 0 8px 20px rgba(0,0,0,.4)" }}>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${COLS}, ${cell}px)` }}>
              {inventory.map((row, r) => row.map((symbol, c) => {
                const key = `${r}-${c}`;
                return (
                  <div
                    key={key}
                    ref={(el) => { slotRefs.current[r * COLS + c] = el; }}
                    className="relative flex items-center justify-center"
                    style={{ width: cell, height: cell, background: "#22164a", boxShadow: "inset 2px 2px 0 #120a2b, inset -2px -2px 0 #4a3390" }}
                  >
                    <AnimatePresence>
                      {symbol !== EMPTY && (
                        <motion.div
                          key={`${key}-${symbol}`}
                          initial={{ y: -cell * 1.5, opacity: 0 }}
                          animate={{ y: 0, opacity: 1, scale: glowSlot === key ? [1, 1.2, 1] : 1 }}
                          exit={{ opacity: 0, scale: 0.5 }}
                          transition={{ type: "spring", stiffness: 500, damping: 26 }}
                          className={glowSlot === key ? "drop-shadow-[0_0_8px_#d39cff]" : symbol === 6 ? "drop-shadow-[0_0_6px_#b36bff]" : ""}
                        >
                          <ItemSprite symbol={symbol} size={slot} />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              }))}
            </div>
          </div>

          {/* Blocks */}
          <div className="mx-auto mt-5" style={{ width: cell * COLS }}>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${COLS}, ${cell}px)` }}>
              {grid.map((row, r) => row.map((b, c) => (
                <div
                  key={`${gridKey}-${r}-${c}`}
                  ref={(el) => { cellRefs.current[r * COLS + c] = el; }}
                  className="relative"
                  style={{ width: cell, height: cell }}
                >
                  {activeCol === c && <div className="absolute inset-0 bg-white/10 pointer-events-none" />}
                  {!b.broken && (
                    <motion.div
                      initial={{ y: -cell * (ROWS + 2), opacity: 0 }}
                      animate={hitCell?.startsWith(`${r}-${c}-`) ? { y: 0, opacity: 1, scale: [1, 0.9, 1], rotate: [0, -3, 2, 0] } : { y: 0, opacity: 1 }}
                      transition={{ y: { type: "spring", stiffness: 300, damping: 22, delay: (ROWS - r) * 0.04 + c * 0.015 }, default: { duration: 0.15 } }}
                      key={hitCell?.startsWith(`${r}-${c}-`) ? hitCell : "idle"}
                    >
                      <BlockSprite type={b.type} size={cell} damage={1 - b.durability / b.maxDurability} />
                    </motion.div>
                  )}
                </div>
              )))}
            </div>

            {/* Chests */}
            <div className="grid mt-0.5" style={{ gridTemplateColumns: `repeat(${COLS}, ${cell}px)` }}>
              {chests.map((m, c) => (
                <div key={c} className="relative flex items-end justify-center" style={{ height: cell }}>
                  <motion.div animate={m ? { y: [0, -10, 0], scale: [1, 1.15, 1] } : {}} transition={{ duration: 0.45 }}>
                    <ChestSprite size={cell - 4} open={!!m} />
                  </motion.div>
                  {m && (
                    <motion.div
                      initial={{ scale: 0, y: 0 }}
                      animate={{ scale: 1, y: -cell * 0.45 }}
                      className="absolute top-0 px-1 rounded-sm bg-[#1b1b1b]/85 text-[#ffe17a] font-black text-sm"
                      style={{ textShadow: "1px 1px 0 #000" }}
                    >
                      ×{m}
                    </motion.div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Ground */}
          <div className="absolute left-[-100vw] right-[-100vw] bottom-[-400px] h-[400px] -z-0" />

          {/* Flying item */}
          <AnimatePresence>
            {flyer && (
              <motion.div
                key="flyer"
                className="absolute z-30 pointer-events-none"
                style={{ left: 0, top: 0 }}
                initial={false}
                animate={{ x: flyer.x - slot / 2, y: flyer.y - slot / 2, rotate: flyer.swing ? (flyer.swing % 2 ? -55 : 15) : 0 }}
                exit={{ opacity: 0, scale: 0.6 }}
                transition={{ x: { duration: 0.24 }, y: { duration: 0.24 }, rotate: { duration: 0.1 } }}
              >
                <ItemSprite symbol={flyer.symbol} size={slot} />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Effects */}
          {fx.map((f) => <FxView key={f.id} fx={f} cell={cell} />)}
        </div>

        {/* Grass + dirt */}
        <div className="relative">
          <div className="h-3 bg-[#4a3390] border-t-4 border-[#8a68ff]" />
          <div className="h-10 bg-[#24164a]" style={{ backgroundImage: "radial-gradient(#5ff0ff 1.5px, transparent 2px), radial-gradient(#3a2470 2px, transparent 2px)", backgroundSize: "38px 22px, 14px 14px" }} />
          {/* Win bar */}
          <div className="absolute inset-x-0 top-1 flex justify-center">
            <motion.div
              key={Math.round(displayWin)}
              animate={{ scale: [1.06, 1] }}
              className="px-4 py-1 min-w-[150px] text-center font-black text-lg tabular-nums"
              style={{ background: "linear-gradient(180deg,#ffe7a6,#fbbf45 45%,#ef9a26)", color: "#3a1c02", borderRadius: 12, boxShadow: "inset 0 1.5px 0 #fff6da, inset 0 -3px 0 #c36d10", fontFamily: "var(--font-display)" }}
            >
              {formatStars(displayWin)} ★
            </motion.div>
          </div>
        </div>
      </motion.div>

      {/* Controls */}
      <div className="gs-dock space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button onClick={() => setModal("info")} className="w-11 h-11 rounded-full bg-[#2a1c4c] flex items-center justify-center text-white"><Info className="w-5 h-5" /></button>
          <button
            onClick={() => { if (!busy && !inBonus) { sfx.click(); setModal("buy"); } }}
            disabled={busy || inBonus}
            className="w-11 h-11 rounded-full bg-gradient-to-br from-fuchsia-500 to-purple-700 flex items-center justify-center text-white disabled:opacity-40"
            data-testid="button-bonus-buy"
          >
            <ShoppingCart className="w-5 h-5" />
          </button>
          <motion.button
            whileTap={{ scale: 0.92 }}
            onClick={() => void spin(false)}
            disabled={busy || inBonus}
            className="w-[72px] h-[72px] rounded-full gold-btn flex items-center justify-center text-[#3a1c02] disabled:opacity-60 shadow-[0_6px_18px_rgba(246,189,74,.35)]"
            data-testid="button-spin"
          >
            <RotateCw className={`w-8 h-8 ${busy ? "animate-spin" : ""}`} strokeWidth={3} />
          </motion.button>
          <button
            onClick={() => { sfx.click(); setAutoSpin((v) => !v); }}
            disabled={inBonus}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${autoSpin ? "bg-amber-400 text-black" : "bg-[#2a1c4c] text-white"}`}
            data-testid="button-auto"
          >
            <Repeat className="w-5 h-5" />
          </button>
          <button
            onClick={() => { if (!busy && !inBonus) { sfx.click(); setExtraChance((v) => !v); } }}
            className={`w-11 h-11 rounded-full flex items-center justify-center ${extraChance ? "bg-amber-400 text-black" : "bg-[#2a1c4c] text-white"}`}
            title="Шанс бонуса ×5 (ставка ×3)"
            data-testid="button-extra"
          >
            <Zap className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-2xl bg-[#0d0720] px-3 py-1.5">
            <div className="text-[10px] uppercase text-white/50">Баланс</div>
            <div className="text-white font-bold tabular-nums">{formatStars(balance)} ★</div>
          </div>
          <div className="rounded-2xl bg-[#0d0720] px-2 py-1.5 flex items-center gap-1">
            <button onClick={() => changeBet(-1)} className="w-8 h-8 rounded-lg bg-[#33235a] text-white flex items-center justify-center"><Minus className="w-4 h-4" /></button>
            <div className="flex-1 text-center">
              <div className="text-[10px] uppercase text-white/50">Ставка{extraChance ? " ×3" : ""}</div>
              <div className="text-white font-bold tabular-nums">{formatStars(cost)} ★</div>
            </div>
            <button onClick={() => changeBet(1)} className="w-8 h-8 rounded-lg bg-[#33235a] text-white flex items-center justify-center"><Plus className="w-4 h-4" /></button>
          </div>
        </div>
      </div>

      {/* Modals */}
      <AnimatePresence>
        {modal && (
          <motion.div className="fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div
              initial={{ scale: 0.8, y: 20 }} animate={{ scale: 1, y: 0 }}
              className="relative w-full max-w-sm p-4 text-white"
              style={{ background: "linear-gradient(180deg,#2a1c4c,#1c1236)", borderRadius: 22, boxShadow: "inset 0 1px 0 rgba(255,255,255,.15), 0 20px 50px rgba(0,0,0,.5)" }}
            >
              {(modal === "buy" || modal === "info") && (
                <button className="absolute top-2 right-2 text-white/60" onClick={() => setModal(null)}><X className="w-5 h-5" /></button>
              )}

              {modal === "buy" && (
                <div className="text-center space-y-3">
                  <div className="flex justify-center gap-1">{[0, 1, 2].map((i) => <CrystalSprite key={i} size={40} />)}</div>
                  <div className="text-xl font-black">Купить бонус</div>
                  <p className="text-sm text-white/70">5 прокрутов на одной шахте: блоки не восстанавливаются, кирки докапывают до сундуков с множителями.</p>
                  <div className="text-2xl font-black text-[#ffe17a]">{formatStars(bet * BONUS_PRICE)} ★</div>
                  <button
                    className="w-full h-11 font-black text-black disabled:opacity-50"
                    style={{ background: "#ffd54f", boxShadow: "inset 2px 2px 0 #fff3b0, inset -2px -2px 0 #b88a10" }}
                    disabled={bet * BONUS_PRICE > balance}
                    onClick={() => void spin(true)}
                  >
                    {bet * BONUS_PRICE > balance ? "Недостаточно звёзд" : "Купить"}
                  </button>
                </div>
              )}

              {modal !== "buy" && modal !== "info" && "intro" in modal && (
                <div className="text-center space-y-3">
                  <motion.div animate={{ rotate: [0, -8, 8, 0], scale: [1, 1.1, 1] }} transition={{ repeat: Infinity, duration: 1.4 }} className="flex justify-center"><CrystalSprite size={72} /></motion.div>
                  <div className="text-2xl font-black text-[#d39cff]">БОНУС!</div>
                  <p className="text-sm text-white/80">{modal.intro} прокрутов. Шахта сохраняется между прокрутами — сломайте колонку до конца и откройте сундук.</p>
                  <button className="w-full h-11 font-black text-black" style={{ background: "#d39cff" }} onClick={() => { sfx.click(); setModal(null); }}>Начать</button>
                </div>
              )}

              {modal !== "buy" && modal !== "info" && "resume" in modal && (
                <div className="text-center space-y-3">
                  <CrystalSprite size={56} />
                  <div className="text-xl font-black">Незавершённый бонус</div>
                  <p className="text-sm text-white/80">Осталось прокрутов: {modal.resume}</p>
                  <button className="w-full h-11 font-black text-black" style={{ background: "#d39cff" }} onClick={() => setModal(null)}>Продолжить</button>
                </div>
              )}

              {modal !== "buy" && modal !== "info" && "end" in modal && (
                <div className="text-center space-y-3">
                  <div className="text-lg font-bold text-white/70">Бонус завершён</div>
                  <div className="text-4xl font-black text-[#ffe17a]" style={{ textShadow: "3px 3px 0 #7a5a00" }}>{formatStars(modal.end)} ★</div>
                  <button className="w-full h-11 font-black text-black" style={{ background: "#ffd54f" }} onClick={() => { setModal(null); setGrid(randomGrid()); setGridKey((k) => k + 1); }}>Забрать</button>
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

function FxView({ fx, cell }: { fx: Fx; cell: number }) {
  if (fx.kind === "text") {
    return (
      <motion.div
        className={`absolute z-40 pointer-events-none font-black ${fx.big ? "text-2xl text-[#ffe17a]" : "text-sm text-white"}`}
        style={{ left: fx.x, top: fx.y, textShadow: "2px 2px 0 #000", translateX: "-50%" }}
        initial={{ y: 0, opacity: 0, scale: 0.6 }}
        animate={{ y: -cell * (fx.big ? 1.3 : 0.9), opacity: [0, 1, 1, 0], scale: 1 }}
        transition={{ duration: fx.big ? 1.3 : 1 }}
      >
        {fx.text}
      </motion.div>
    );
  }
  if (fx.kind === "boom") {
    return (
      <motion.div
        className="absolute z-40 pointer-events-none rounded-full"
        style={{ left: fx.x - cell * 1.5, top: fx.y - cell * 1.5, width: cell * 3, height: cell * 3, background: "radial-gradient(circle, #fff7c2 0%, #ffb300 35%, #ff5722 60%, transparent 72%)" }}
        initial={{ scale: 0.2, opacity: 1 }}
        animate={{ scale: 1.4, opacity: 0 }}
        transition={{ duration: 0.6 }}
      />
    );
  }
  const shards = Array.from({ length: 10 }, (_, i) => {
    const angle = (i / 10) * Math.PI * 2 + Math.random() * 0.5;
    const dist = cell * (0.5 + Math.random() * 0.8);
    return { dx: Math.cos(angle) * dist, dy: Math.sin(angle) * dist - cell * 0.3, s: 4 + Math.random() * 5 };
  });
  return (
    <>
      {shards.map((s, i) => (
        <motion.div
          key={i}
          className="absolute z-30 pointer-events-none"
          style={{ left: fx.x, top: fx.y, width: s.s, height: s.s, background: fx.color, boxShadow: "1px 1px 0 rgba(0,0,0,.35)" }}
          initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
          animate={{ x: s.dx, y: [0, s.dy, s.dy + cell], opacity: [1, 1, 0], rotate: 180 }}
          transition={{ duration: 0.75, ease: "easeOut" }}
        />
      ))}
    </>
  );
}

function CaveGlow() {
  const gems = [
    { l: "6%", t: "14%", c: "#5ff0ff", s: 18 }, { l: "88%", t: "8%", c: "#ff63c3", s: 14 }, { l: "80%", t: "46%", c: "#ffce6b", s: 12 },
    { l: "4%", t: "58%", c: "#8a68ff", s: 16 }, { l: "50%", t: "4%", c: "#3df0a2", s: 10 },
  ];
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
      {gems.map((g, i) => (
        <motion.div key={i} className="absolute" style={{ left: g.l, top: g.t, width: g.s, height: g.s * 1.5, background: g.c, clipPath: "polygon(50% 0, 100% 35%, 50% 100%, 0 35%)", filter: `drop-shadow(0 0 8px ${g.c})` }}
          animate={{ opacity: [0.45, 1, 0.45] }} transition={{ duration: 2.4 + i * 0.4, repeat: Infinity }} />
      ))}
    </div>
  );
}

function Clouds() {
  const clouds = [
    { top: "6%", w: 90, d: 38, delay: 0 },
    { top: "22%", w: 60, d: 30, delay: -12 },
    { top: "40%", w: 110, d: 46, delay: -25 },
    { top: "62%", w: 70, d: 34, delay: -8 },
  ];
  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden">
      {clouds.map((c, i) => (
        <motion.div
          key={i}
          className="absolute"
          style={{ top: c.top, width: c.w, height: c.w * 0.28, background: "#fff", boxShadow: `${c.w * 0.2}px -${c.w * 0.1}px 0 #fff, 0 ${c.w * 0.08}px 0 #e6f4ff` }}
          initial={{ x: "-30vw" }}
          animate={{ x: "120vw" }}
          transition={{ duration: c.d, repeat: Infinity, ease: "linear", delay: c.delay }}
        />
      ))}
    </div>
  );
}

function Paytable() {
  return (
    <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
      <div className="text-lg font-black">Как играть</div>
      <p className="text-xs text-white/75">
        В инвентарь падают предметы. Кирки в колонке бьют блоки под собой сверху вниз; за каждый сломанный блок вы получаете его цену × ставка.
        Если колонку сломали до дна, открывается сундук и умножает выигрыш прокрута.
      </p>
      <div className="grid grid-cols-2 gap-2">
        {PICKAXE_INFO.map((p, i) => (
          <div key={i} className="flex items-center gap-2 bg-black/30 p-1.5">
            <ItemSprite symbol={i} size={28} />
            <div className="text-[11px] leading-tight">{p.name}<br /><span className="text-white/60">{p.hits} удар(а)</span></div>
          </div>
        ))}
        <div className="flex items-center gap-2 bg-black/30 p-1.5"><BookSprite size={28} /><div className="text-[11px] leading-tight">Книга<br /><span className="text-white/60">все кирки колонки бьют по 5</span></div></div>
        <div className="flex items-center gap-2 bg-black/30 p-1.5"><TntSprite size={28} /><div className="text-[11px] leading-tight">TNT<br /><span className="text-white/60">взрывает блок и соседей</span></div></div>
        <div className="flex items-center gap-2 bg-black/30 p-1.5 col-span-2"><CrystalSprite size={28} /><div className="text-[11px] leading-tight">Кристалл: 3 и больше — бонус на 5+ прокрутов на сохранённой шахте</div></div>
      </div>
      <div className="text-sm font-bold">Блоки</div>
      <div className="grid grid-cols-3 gap-2">
        {BLOCK_INFO.map((b, i) => (
          <div key={i} className="flex flex-col items-center bg-black/30 p-1.5">
            <BlockSprite type={i} size={30} />
            <span className="text-[10px] mt-1">{b.name}</span>
            <span className="text-[10px] text-[#ffe17a]">×{b.payout}</span>
            <span className="text-[9px] text-white/50">прочность {b.durability}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
