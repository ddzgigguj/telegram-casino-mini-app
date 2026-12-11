import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { BettingPanel } from "@/components/BettingPanel";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";
import { sfx } from "@/lib/sfx";
import { GameShell, HistoryStrip, Stat, type Chip } from "@/components/gs/GameShell";
import { WinFx, type Win } from "@/components/gs/WinFx";
import { Gem, Bomb } from "@/components/gs/TileArt";
import { StarIcon } from "@/components/shell/StarIcon";

interface MinesGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type CellState = "hidden" | "gem" | "mine";
const GRID_SIZE = 25;
const MINE_OPTIONS = [1, 3, 5, 10, 15, 20];

function Shards({ color }: { color: string }) {
  return (
    <span className="absolute inset-0 pointer-events-none">
      {Array.from({ length: 8 }, (_, i) => {
        const a = (i / 8) * Math.PI * 2;
        return (
          <motion.span
            key={i}
            className="absolute left-1/2 top-1/2 w-1.5 h-1.5 rounded-sm"
            style={{ background: color }}
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }}
            animate={{ x: Math.cos(a) * 34, y: Math.sin(a) * 34, opacity: 0, rotate: 180 }}
            transition={{ duration: 0.55, ease: "easeOut" }}
          />
        );
      })}
    </span>
  );
}

function Tile({ state, index, hit, ended, live, onClick }: { state: CellState; index: number; hit: boolean; ended: boolean; live: boolean; onClick: () => void }) {
  const open = state !== "hidden";
  const dim = ended && open && !hit && state === "mine";
  return (
    <button
      onClick={onClick}
      disabled={!live || open}
      className="relative block w-full aspect-square [perspective:600px] disabled:cursor-default"
      aria-label={open ? (state === "gem" ? "Кристалл" : "Мина") : `Клетка ${index + 1}`}
      data-testid={`cell-${index}`}
    >
      <motion.div className="absolute inset-0 [transform-style:preserve-3d]" initial={false} animate={{ rotateY: open ? 180 : 0 }} transition={{ type: "spring", stiffness: 260, damping: 20 }}>
        {/* closed face */}
        <div
          className={`absolute inset-0 rounded-[14px] [backface-visibility:hidden] transition-transform ${live ? "active:scale-90" : ""}`}
          style={{
            background: live ? "linear-gradient(180deg,#8a68ff,#5b37d6)" : "linear-gradient(180deg,#5a4594,#3a2a6b)",
            boxShadow: "inset 0 2px 0 rgba(255,255,255,.35), inset 0 -5px 0 rgba(20,6,60,.55), 0 4px 10px rgba(0,0,0,.35)",
          }}
        >
          <span className="absolute inset-[22%] rounded-full" style={{ background: "radial-gradient(circle, rgba(255,255,255,.22), transparent 70%)" }} />
        </div>
        {/* open face */}
        <div
          className="absolute inset-0 rounded-[14px] [backface-visibility:hidden] [transform:rotateY(180deg)] flex items-center justify-center"
          style={{
            background: state === "gem" ? "radial-gradient(circle at 50% 40%, #1d6a8f, #0b2347)" : hit ? "radial-gradient(circle, #ff6a5c, #8f1030)" : "#1c1236",
            boxShadow: state === "gem" ? "inset 0 0 0 2px #5ff0ff, 0 0 18px rgba(95,240,255,.45)" : hit ? "inset 0 0 0 2px #ffb0a0, 0 0 22px rgba(255,80,80,.6)" : "inset 0 0 0 1px rgba(255,255,255,.08)",
            opacity: dim ? 0.55 : 1,
          }}
        >
          {state !== "hidden" && (
            <svg viewBox="-40 -48 90 90" className="w-[72%] h-[72%]">{state === "gem" ? <Gem /> : <Bomb />}</svg>
          )}
        </div>
      </motion.div>
      {state === "gem" && <Shards color="#8dfff0" />}
      {hit && <Shards color="#ffcf4d" />}
    </button>
  );
}

export function MinesGame({ balance, onBalanceChange, onBack }: MinesGameProps) {
  const gameConfig = starsGameConfig("mines");
  const { hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();

  const [minesCount, setMinesCount] = useState(3);
  const [isPlaying, setIsPlaying] = useState(false);
  const [betAmount, setBetAmount] = useState(0);
  const [cells, setCells] = useState<CellState[]>(Array(GRID_SIZE).fill("hidden"));
  const [revealedCount, setRevealedCount] = useState(0);
  const [currentMultiplier, setCurrentMultiplier] = useState(1);
  const [nextMultiplier, setNextMultiplier] = useState<number | null>(null);
  const [isGameOver, setIsGameOver] = useState(false);
  const [isWin, setIsWin] = useState(false);
  const [gameId, setGameId] = useState("");
  const [hitIndex, setHitIndex] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [shake, setShake] = useState(0);
  const [win, setWin] = useState<Win | null>(null);
  const [history, setHistory] = useState<Chip[]>([]);

  useEffect(() => { setCurrentGame("mines"); }, [setCurrentGame]);

  const refreshUser = (newBalance?: number) => {
    if (newBalance !== undefined) onBalanceChange(newBalance);
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
  };

  const showError = (error: any) => {
    toast({ title: t("error"), description: error?.message || `${t("failedToStart")}. ${t("tryAgain")}`, variant: "destructive" });
  };

  const pushHistory = (c: Chip) => setHistory((h) => [c, ...h].slice(0, 20));

  // Resume an unfinished game after a reload (the money is held by the server round)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/games/mines/active")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const restored: CellState[] = Array(GRID_SIZE).fill("hidden");
        (data.revealed as number[]).forEach((i) => { restored[i] = "gem"; });
        setGameId(data.gameId);
        setMinesCount(data.minesCount);
        setBetAmount(data.betAmount);
        setCells(restored);
        setRevealedCount(data.revealed.length);
        setCurrentMultiplier(data.multiplier);
        setNextMultiplier(data.nextMultiplier ?? null);
        setIsPlaying(true);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const showAllMines = (minePositions: number[] | undefined, hit?: number) => {
    setCells((prev) => {
      const next = [...prev];
      (minePositions || []).forEach((pos) => { if (next[pos] === "hidden") next[pos] = "mine"; });
      if (hit !== undefined) next[hit] = "mine";
      return next;
    });
  };

  // G-02 / S-13: mine positions are generated and kept on the server
  const startMutation = useMutation({
    mutationFn: async (amount: number) => {
      const response = await apiRequest("POST", "/api/games/mines/start", { amount, minesCount, currency: "stars" });
      return response.json();
    },
    onSuccess: (data, amount) => {
      setGameId(data.gameId);
      setCells(Array(GRID_SIZE).fill("hidden"));
      setRevealedCount(0);
      setCurrentMultiplier(data.multiplier ?? 1);
      setNextMultiplier(data.nextMultiplier ?? null);
      setBetAmount(amount);
      setHitIndex(null);
      setIsPlaying(true);
      setIsGameOver(false);
      setIsWin(false);
      setWin(null);
      refreshUser(data.newBalance);
    },
    onError: (error) => { showError(error); queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY }); },
  });

  const finishWin = (payout: number, mult: number) => {
    sfx.bigWin();
    setWin({ id: Date.now(), amount: payout, mult });
    pushHistory({ label: `×${mult.toFixed(2)}`, tone: "win" });
  };

  const cashoutMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/games/mines/cashout", { gameId });
      return response.json();
    },
    onSuccess: (data) => {
      hapticFeedback("heavy");
      sfx.cashout();
      showAllMines(data.minePositions);
      setCurrentMultiplier(data.multiplier);
      setIsGameOver(true);
      setIsWin(true);
      setIsPlaying(false);
      refreshUser(data.newBalance);
      finishWin(Number(data.payout), Number(data.multiplier));
    },
    onError: (error) => { showError(error); queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY }); },
  });

  const revealMutation = useMutation({
    mutationFn: async (cellIndex: number) => {
      const response = await apiRequest("POST", "/api/games/mines/reveal", { gameId, cellIndex });
      return response.json();
    },
    onSuccess: (data, cellIndex) => {
      setPending(null);
      if (data.isMine) {
        hapticFeedback("heavy");
        sfx.explosion();
        setHitIndex(cellIndex);
        showAllMines(data.minePositions, cellIndex);
        setShake((n) => n + 1);
        setIsGameOver(true);
        setIsWin(false);
        setIsPlaying(false);
        pushHistory({ label: "×0", tone: "lose" });
        queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
        return;
      }

      hapticFeedback("light");
      sfx.magic();
      setCells((prev) => { const next = [...prev]; next[cellIndex] = "gem"; return next; });
      setRevealedCount((n) => n + 1);
      setCurrentMultiplier(data.multiplier);
      setNextMultiplier(data.nextMultiplier ?? null);

      if (data.gameOver) {
        // Every safe cell revealed: the server already paid out
        showAllMines(data.minePositions);
        setIsGameOver(true);
        setIsWin(true);
        setIsPlaying(false);
        hapticFeedback("heavy");
        refreshUser(data.newBalance);
        finishWin(Number(data.payout), Number(data.multiplier));
      }
    },
    onError: (e) => { setPending(null); showError(e); },
  });

  const busy = revealMutation.isPending || cashoutMutation.isPending;

  const revealCell = (index: number) => {
    if (!isPlaying || cells[index] !== "hidden" || isGameOver || busy) return;
    setPending(index);
    sfx.click();
    revealMutation.mutate(index);
  };

  const cashOut = () => {
    if (!isPlaying || revealedCount === 0 || busy) return;
    cashoutMutation.mutate();
  };

  const resetGame = () => {
    setCells(Array(GRID_SIZE).fill("hidden"));
    setRevealedCount(0);
    setCurrentMultiplier(1);
    setNextMultiplier(null);
    setBetAmount(0);
    setIsPlaying(false);
    setIsGameOver(false);
    setIsWin(false);
    setHitIndex(null);
    setWin(null);
    setGameId("");
  };

  const payout = betAmount * currentMultiplier;
  const gemsLeft = GRID_SIZE - minesCount - revealedCount;

  const dock = isGameOver ? (
    <button className="gs-cta" onClick={() => { hapticFeedback("light"); resetGame(); }} data-testid="button-play-again">{t("playAgain")}</button>
  ) : isPlaying ? (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs text-white/70 px-1">
        <span>Мин: <b className="text-white">{minesCount}</b></span>
        <span>Кристаллов осталось: <b className="text-white">{gemsLeft}</b></span>
      </div>
      <button className="gs-cta green" onClick={cashOut} disabled={revealedCount === 0 || busy} data-testid="button-cash-out">
        {revealedCount === 0 ? "Откройте клетку" : <>{t("cashout")} {formatStars(payout)}<StarIcon className="w-5 h-5 [&_path]:fill-[#04301d]" /></>}
      </button>
    </div>
  ) : (
    <div className="space-y-2.5">
      <div>
        <div className="text-xs text-white/60 mb-1.5 px-1">Количество мин</div>
        <div className="grid grid-cols-6 gap-1.5" role="radiogroup" data-testid="select-mines">
          {MINE_OPTIONS.map((n) => (
            <button key={n} role="radio" aria-checked={minesCount === n} className={`gs-quick ${minesCount === n ? "on" : ""}`} onClick={() => { hapticFeedback("light"); sfx.click(); setMinesCount(n); }} data-testid={`mines-${n}`}>{n}</button>
          ))}
        </div>
      </div>
      <BettingPanel balance={balance} minBet={gameConfig.minBet} maxBet={gameConfig.maxBet} onBet={(a) => { hapticFeedback("medium"); startMutation.mutate(a); }} isPlaying={startMutation.isPending} buttonText={t("start")} />
    </div>
  );

  return (
    <GameShell
      title={t("minesTitle")}
      game="mines"
      balance={balance}
      onBack={onBack}
      testId="page-mines-game"
      scene="radial-gradient(120% 70% at 50% 35%, #2d3fb8 0%, #1a1660 45%, #0d0826 100%)"
      dock={dock}
    >
      <HistoryStrip items={history} empty="Найдите кристаллы и не задевайте мины" />
      <div className="flex mx-3 rounded-2xl bg-black/30 ring-1 ring-white/10 py-2 relative z-10">
        <Stat label="Множитель"><span className="text-[#ffd25e]">×{currentMultiplier.toFixed(2)}</span></Stat>
        <Stat label="Следующий">{nextMultiplier && isPlaying ? <span className="text-[#5ff0ff]">×{Number(nextMultiplier).toFixed(2)}</span> : "—"}</Stat>
        <Stat label="Выигрыш"><span className="inline-flex items-center gap-1">{formatStars(isPlaying || isWin ? payout : 0)}<StarIcon className="w-4 h-4" /></span></Stat>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center px-3 py-3">
        <div key={shake} className={`w-full max-w-[360px] p-2.5 rounded-[22px] ${shake ? "gs-shake" : ""}`} style={{ background: "rgba(10,6,34,.55)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,.08)" }}>
          <div className="grid grid-cols-5 gap-2">
            {cells.map((cell, index) => (
              <div key={index} className={pending === index ? "animate-pulse" : ""}>
                <Tile state={cell} index={index} hit={hitIndex === index} ended={isGameOver} live={isPlaying && !isGameOver && !busy} onClick={() => revealCell(index)} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <AnimatePresence>
        {isGameOver && !isWin && (
          <motion.div className="absolute inset-x-0 top-24 z-30 flex justify-center pointer-events-none" initial={{ scale: 0.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }}>
            <span className="font-display font-black text-3xl text-[#ff4f81] drop-shadow-[0_4px_0_#3a0716]">БУМ!</span>
          </motion.div>
        )}
      </AnimatePresence>
      <WinFx win={win} />
    </GameShell>
  );
}
