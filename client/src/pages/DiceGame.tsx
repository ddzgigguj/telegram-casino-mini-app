import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { BettingPanel } from "@/components/BettingPanel";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { ArrowUp, ArrowDown } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";
import { sfx } from "@/lib/sfx";
import { GameShell, HistoryStrip, Stat, type Chip } from "@/components/gs/GameShell";
import { WinFx, type Win } from "@/components/gs/WinFx";

interface DiceGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

// Same odds as the server: roll 1..100, "over" wins above t, "under" wins below t
const multiplierOf = (t: number, over: boolean) => {
  const chance = over ? (100 - t) / 100 : (t - 1) / 100;
  return chance <= 0 ? 0 : Math.floor((0.97 / chance) * 100) / 100;
};

/** Faceted d20-style gem that shows the rolled number. */
function DiceGem({ value, state, rolling }: { value: number | null; state: "idle" | "win" | "lose"; rolling: boolean }) {
  const [a, b, c] = state === "win" ? ["#a4ffd5", "#3df0a2", "#0c8a55"] : state === "lose" ? ["#ffb3c6", "#ff4f81", "#8f1030"] : ["#d5c4ff", "#8a68ff", "#3c21a8"];
  return (
    <div className="relative w-44 h-44">
    <motion.div
      className="absolute inset-0"
      animate={rolling ? { rotate: [0, 120, 240, 360], scale: [1, 0.9, 1.05, 1] } : { rotate: 0, scale: 1 }}
      transition={rolling ? { duration: 0.6, repeat: Infinity, ease: "linear" } : { type: "spring", stiffness: 300, damping: 12 }}
    >
      <svg viewBox="-100 -100 200 200" className="absolute inset-0 w-full h-full drop-shadow-[0_18px_30px_rgba(0,0,0,.45)]">
        <path d="M0-92 80-46V46L0 92-80 46V-46Z" fill={c} />
        <path d="M0-92 80-46 50 22H-50L-80-46Z" fill={b} />
        <path d="M0-92-80-46-50 22Z" fill={a} opacity=".9" />
        <path d="M-50 22H50L0 92Z" fill={c} opacity=".7" />
        <path d="M-80 46-50 22 0 92Z" fill={b} opacity=".55" /><path d="M80 46 50 22 0 92Z" fill={c} opacity=".85" />
        <path d="M0-92 80-46 50 22Z" fill={c} opacity=".35" />
        <path d="M-50 22 0-60 50 22Z" fill="#fff" opacity=".14" />
        <path d="M-40-60-18-74-46-36Z" fill="#fff" opacity=".7" />
      </svg>
    </motion.div>
      <motion.span
        key={rolling ? "r" : value ?? "x"}
        initial={{ scale: rolling ? 1 : 1.6 }}
        animate={{ scale: 1 }}
        className="absolute inset-0 flex items-center justify-center pb-4 font-display font-black text-5xl text-white tabular-nums"
        style={{ textShadow: "0 3px 0 rgba(0,0,0,.35)" }}
        data-testid="text-roll"
      >
        {value ?? "?"}
      </motion.span>
    </div>
  );
}

export function DiceGame({ balance, onBalanceChange, onBack }: DiceGameProps) {
  const gameConfig = starsGameConfig("dice");
  const { hapticFeedback, user } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();

  const [target, setTarget] = useState(50);
  const [isOver, setIsOver] = useState(true);
  const [lastRoll, setLastRoll] = useState<number | null>(null);
  const [lastWin, setLastWin] = useState<boolean | null>(null);
  const [displayRoll, setDisplayRoll] = useState<number | null>(null);
  const [history, setHistory] = useState<Chip[]>([]);
  const [win, setWin] = useState<Win | null>(null);
  const [lastBet, setLastBet] = useState(0);

  useEffect(() => { setCurrentGame("dice"); }, [setCurrentGame]);

  const winChance = isOver ? 100 - target : target - 1;
  const multiplier = multiplierOf(target, isOver);

  const rollMutation = useMutation({
    mutationFn: async (betAmount: number) => {
      const animateRoll = async () => {
        for (let i = 0; i < 22; i++) {
          await new Promise((r) => setTimeout(r, 45 + i * 2));
          setDisplayRoll(Math.floor(Math.random() * 100) + 1);
          if (i % 3 === 0) sfx.tick();
        }
      };
      const [response] = await Promise.all([
        apiRequest("POST", "/api/games/dice/roll", { odejs: user?.id, amount: betAmount, target, isOver, currency: "stars" }),
        animateRoll(),
      ]);
      return response.json();
    },
    onSuccess: (data) => {
      setLastRoll(data.roll);
      setDisplayRoll(data.roll);
      setLastWin(data.isWin);
      setHistory((prev) => [{ label: String(data.roll), tone: data.isWin ? "win" : "lose" } as Chip, ...prev].slice(0, 20));
      if (data.newBalance !== undefined) onBalanceChange(data.newBalance);
      if (data.isWin) {
        hapticFeedback("heavy");
        sfx.bigWin();
        setWin({ id: Date.now(), amount: Number(data.payout), mult: Number(data.multiplier ?? multiplier) });
      } else {
        hapticFeedback("rigid");
        sfx.lose();
      }
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
    },
    onError: () => {
      setDisplayRoll(lastRoll);
      toast({ title: t("error"), description: `${t("failedToRoll")}. ${t("tryAgain")}`, variant: "destructive" });
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
    },
  });

  const rolling = rollMutation.isPending;
  const roll = (betAmount: number) => {
    if (rolling) return;
    hapticFeedback("medium");
    setWin(null);
    setLastWin(null);
    setLastBet(betAmount);
    rollMutation.mutate(betAmount);
  };

  const shown = rolling ? displayRoll : lastRoll;
  const state = rolling || lastWin === null ? "idle" : lastWin ? "win" : "lose";
  const markerPct = shown ? ((shown - 1) / 99) * 100 : null;
  const thumbPct = ((target - 2) / 96) * 100;
  // zone colours along the track
  const green = "#3df0a2", red = "#ff4f81";
  const track = isOver
    ? `linear-gradient(90deg, ${red} 0 ${target}%, ${green} ${target}% 100%)`
    : `linear-gradient(90deg, ${green} 0 ${target}%, ${red} ${target}% 100%)`;

  const setSide = (over: boolean) => { if (rolling) return; hapticFeedback("light"); sfx.click(); setIsOver(over); };

  const dock = (
    <div className="space-y-2.5">
      <BettingPanel balance={balance} minBet={gameConfig.minBet} maxBet={gameConfig.maxBet} onBet={roll} isPlaying={rolling} buttonText={rolling ? t("rolling") : t("roll")} />
    </div>
  );

  return (
    <GameShell
      title={t("diceTitle")}
      game="dice"
      balance={balance}
      onBack={onBack}
      testId="page-dice-game"
      scene="radial-gradient(110% 65% at 50% 30%, #b3184f 0%, #5a0c3c 45%, #170722 100%)"
      dock={dock}
    >
      <HistoryStrip items={history} empty="Выберите число и сторону, затем бросайте" />

      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center">
        <div className="gs-rays" style={{ opacity: state === "win" ? 0.35 : 0.1 }} />
        <DiceGem value={shown} state={state} rolling={rolling} />
        <div className="h-8 mt-1">
          {state !== "idle" && (
            <motion.span initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className={`gs-chip ${state === "win" ? "win" : "lose"} text-sm`}>
              {state === "win" ? `${t("youWon")} · ×${multiplier.toFixed(2)}` : `${t("youLost")} · ${formatStars(lastBet)} ★`}
            </motion.span>
          )}
        </div>
      </div>

      {/* Target track */}
      <div className="relative z-10 mx-3 mb-3 rounded-[22px] p-3.5 space-y-3" style={{ background: "rgba(16,6,30,.7)", boxShadow: "inset 0 0 0 1px rgba(255,255,255,.08)" }}>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/40">
          <button onClick={() => setSide(false)} className={`h-10 rounded-xl flex items-center justify-center gap-1.5 font-display font-bold text-sm transition-colors ${!isOver ? "gold-btn" : "text-white/70"}`} data-testid="button-under">
            <ArrowDown className="w-4 h-4" /> {t("under")} {target}
          </button>
          <button onClick={() => setSide(true)} className={`h-10 rounded-xl flex items-center justify-center gap-1.5 font-display font-bold text-sm transition-colors ${isOver ? "gold-btn" : "text-white/70"}`} data-testid="button-over">
            <ArrowUp className="w-4 h-4" /> {t("over")} {target}
          </button>
        </div>

        <div className="relative h-12 pt-5">
          {markerPct !== null && (
            <motion.div className="absolute top-0 -translate-x-1/2 z-10" animate={{ left: `${markerPct}%` }} transition={rolling ? { duration: 0.05 } : { type: "spring", stiffness: 300, damping: 18 }}>
              <span className={`block px-2 py-0.5 rounded-lg font-display font-bold text-xs ${state === "win" ? "bg-[#3df0a2] text-[#04301d]" : state === "lose" ? "bg-[#ff4f81] text-white" : "bg-white text-[#21163d]"}`}>{shown}</span>
            </motion.div>
          )}
          <div className="relative h-3 rounded-full" style={{ background: track, boxShadow: "inset 0 2px 3px rgba(0,0,0,.35)" }}>
            <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full gold-btn border-[3px] border-[#3a1c02]/60 pointer-events-none" style={{ left: `${thumbPct}%` }} />
          </div>
          <input
            type="range" min={2} max={98} step={1} value={target}
            onChange={(e) => { setTarget(Number(e.target.value)); if (Number(e.target.value) % 4 === 0) sfx.tick(); }}
            disabled={rolling}
            aria-label={t("target")}
            className="absolute inset-x-0 top-3 h-8 w-full opacity-0 cursor-pointer"
            data-testid="slider-target"
          />
          <div className="flex justify-between text-[10px] text-white/50 mt-2 tabular-nums"><span>1</span><span>25</span><span>50</span><span>75</span><span>100</span></div>
        </div>

        <div className="flex rounded-2xl bg-black/30 py-2">
          <Stat label={t("chance")}>{winChance}%</Stat>
          <Stat label={t("multiplier")}><span className="text-[#ffd25e]">×{multiplier.toFixed(2)}</span></Stat>
          <Stat label="Цель">{isOver ? ">" : "<"} {target}</Stat>
        </div>
      </div>
      <WinFx win={win} />
    </GameShell>
  );
}
