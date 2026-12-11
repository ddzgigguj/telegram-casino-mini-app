import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { BettingPanel } from "@/components/BettingPanel";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Share2 } from "lucide-react";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";
import { sfx } from "@/lib/sfx";
import { GameShell, HistoryStrip, type Chip } from "@/components/gs/GameShell";
import { WinFx, type Win } from "@/components/gs/WinFx";
import { HandArt } from "@/components/gs/TileArt";

interface ScissorsGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type Choice = "rock" | "paper" | "scissors";
type Result = "win" | "lose" | "draw" | null;

const CHOICES: Choice[] = ["rock", "paper", "scissors"];
const PLAYER_SKIN = ["#ffd089", "#f19a3c"];
const BOT_SKIN = ["#8fd0ff", "#3477d9"];

function Hand({ kind, bot, phase, result }: { kind: Choice; bot?: boolean; phase: "idle" | "shake" | "show"; result: Result }) {
  const won = result && ((bot && result === "lose") || (!bot && result === "win"));
  const lost = result && ((bot && result === "win") || (!bot && result === "lose"));
  return (
    <motion.div
      className="relative w-36 h-40"
      animate={
        phase === "shake" ? { y: bot ? [0, 26, 0, 26, 0, 26, 0] : [0, -26, 0, -26, 0, -26, 0] }
        : phase === "show" ? { y: 0, scale: won ? 1.12 : lost ? 0.9 : 1, opacity: lost ? 0.7 : 1 }
        : { y: 0, scale: 1, opacity: 1 }
      }
      transition={phase === "shake" ? { duration: 1.2, ease: "easeInOut" } : { type: "spring", stiffness: 300, damping: 14 }}
    >
      {won && <div className="absolute inset-0 rounded-full blur-2xl" style={{ background: "rgba(61,240,162,.45)" }} />}
      <svg viewBox="-75 -80 150 160" className="relative w-full h-full drop-shadow-[0_10px_20px_rgba(0,0,0,.4)]">
        <g transform={bot ? "rotate(180)" : undefined}>
          <HandArt kind={kind} skin={bot ? BOT_SKIN : PLAYER_SKIN} cuff={bot ? "#152a7a" : "#e0335f"} />
        </g>
      </svg>
    </motion.div>
  );
}

export function ScissorsGame({ balance, onBalanceChange, onBack }: ScissorsGameProps) {
  const gameConfig = starsGameConfig("scissors");
  const { hapticFeedback, user, shareGameResult } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();

  const [playerChoice, setPlayerChoice] = useState<Choice | null>(null);
  const [computerChoice, setComputerChoice] = useState<Choice | null>(null);
  const [result, setResult] = useState<Result>(null);
  const [phase, setPhase] = useState<"idle" | "shake" | "show">("idle");
  const [history, setHistory] = useState<Chip[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<Choice>("rock");
  const [win, setWin] = useState<Win | null>(null);

  useEffect(() => { setCurrentGame("scissors"); }, [setCurrentGame]);

  const label = (c: Choice) => ({ rock: "Камень", paper: "Бумага", scissors: "Ножницы" })[c];

  const playMutation = useMutation({
    mutationFn: async ({ betAmount, choice }: { betAmount: number; choice: Choice }) => {
      const [response] = await Promise.all([
        apiRequest("POST", "/api/games/scissors/play", { odejs: user?.id, amount: betAmount, choice, currency: "stars" }),
        new Promise((r) => setTimeout(r, 1250)),
      ]);
      return response.json();
    },
    onMutate: ({ choice }) => {
      setPlayerChoice(choice);
      setComputerChoice(null);
      setResult(null);
      setWin(null);
      setPhase("shake");
      [0, 400, 800].forEach((d) => setTimeout(() => sfx.hit(), d + 180));
    },
    onSuccess: (data) => {
      setComputerChoice(data.computerChoice);
      setResult(data.result);
      setPhase("show");
      if (data.newBalance !== undefined) onBalanceChange(data.newBalance);
      setHistory((prev) => [{ label: data.result === "win" ? "Победа" : data.result === "lose" ? "Поражение" : "Ничья", tone: data.result === "win" ? "win" : data.result === "lose" ? "lose" : "mid" } as Chip, ...prev].slice(0, 20));
      if (data.result === "win") {
        hapticFeedback("heavy");
        sfx.bigWin();
        setWin({ id: Date.now(), amount: Number(data.payout), mult: Number(data.multiplier) });
      } else if (data.result === "draw") {
        hapticFeedback("medium");
        sfx.coin();
      } else {
        hapticFeedback("rigid");
        sfx.lose();
      }
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
    },
    onError: () => {
      setPhase("idle");
      setPlayerChoice(null);
      toast({ title: t("error"), description: `${t("failedToPlay")}. ${t("tryAgain")}`, variant: "destructive" });
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
    },
  });

  const handlePlay = (betAmount: number) => {
    if (playMutation.isPending) return;
    hapticFeedback("medium");
    playMutation.mutate({ betAmount, choice: selectedChoice });
  };

  const resetGame = () => {
    setPlayerChoice(null);
    setComputerChoice(null);
    setResult(null);
    setPhase("idle");
    setWin(null);
  };

  const shaking = phase === "shake";
  const playerShown: Choice = shaking ? "rock" : playerChoice ?? selectedChoice;
  const botShown: Choice = shaking || !computerChoice ? "rock" : computerChoice;

  const dock = result ? (
    <div className="flex gap-2">
      <button className="gs-cta" onClick={() => { hapticFeedback("light"); resetGame(); }} data-testid="button-play-again">{t("playAgain")}</button>
      {result === "win" && (
        <button className="gs-cta violet !w-14 flex-shrink-0" aria-label="Поделиться" onClick={() => { hapticFeedback("light"); shareGameResult("Я выиграл в Цу-е-фа! Играй со мной в GRAND STAKE"); }} data-testid="button-share">
          <Share2 className="w-5 h-5" />
        </button>
      )}
    </div>
  ) : (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("chooseMove")}>
        {CHOICES.map((c) => {
          const on = selectedChoice === c;
          return (
            <button
              key={c}
              role="radio"
              aria-checked={on}
              disabled={playMutation.isPending}
              onClick={() => { hapticFeedback("light"); sfx.click(); setSelectedChoice(c); }}
              className={`relative h-[72px] rounded-2xl flex flex-col items-center justify-center transition-all ${on ? "bg-[#3a2470] ring-2 ring-[#ffce6b] -translate-y-0.5" : "bg-[#2a1c4c]"}`}
              data-testid={`button-${c}`}
            >
              <svg viewBox="-60 -70 120 150" className="w-9 h-11"><HandArt kind={c} skin={PLAYER_SKIN} /></svg>
              <span className={`text-[11px] font-semibold ${on ? "text-[#ffce6b]" : "text-white/70"}`}>{label(c)}</span>
            </button>
          );
        })}
      </div>
      <BettingPanel balance={balance} minBet={gameConfig.minBet} maxBet={gameConfig.maxBet} onBet={handlePlay} isPlaying={playMutation.isPending} buttonText={playMutation.isPending ? t("playing") : t("play")} />
    </div>
  );

  return (
    <GameShell
      title="Цу-е-фа"
      game="scissors"
      balance={balance}
      onBack={onBack}
      testId="page-scissors-game"
      scene="linear-gradient(180deg, #1f3fb8 0%, #2a1a74 48%, #6d1450 52%, #e0335f 130%)"
      dock={dock}
    >
      <HistoryStrip items={history} empty="Победа платит ×1.94, ничья возвращает ставку" />
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-between py-1">
        <div className="flex flex-col items-center">
          <span className="text-[11px] font-semibold text-white/70 mb-0.5">Соперник</span>
          <Hand kind={botShown} bot phase={phase} result={result} />
        </div>

        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 flex items-center justify-center pointer-events-none">
          <div className="absolute inset-x-6 h-[3px] rounded-full bg-white/25" />
          <AnimatePresence mode="wait">
            {result ? (
              <motion.span key="res" initial={{ scale: 0.3, rotate: -8 }} animate={{ scale: 1, rotate: 0 }} className={`relative px-4 py-1.5 rounded-2xl font-display font-black text-xl ${result === "win" ? "bg-[#3df0a2] text-[#04301d]" : result === "lose" ? "bg-[#ff4f81] text-white" : "bg-[#ffce6b] text-[#3a1c02]"}`} data-testid="text-result">
                {result === "win" ? t("youWon") : result === "lose" ? t("youLost") : t("tie")}
              </motion.span>
            ) : (
              <motion.span key="vs" className="relative w-14 h-14 rounded-full gold-btn flex items-center justify-center font-display font-black text-lg" animate={shaking ? { scale: [1, 1.15, 1] } : {}} transition={{ repeat: Infinity, duration: 0.4 }}>VS</motion.span>
            )}
          </AnimatePresence>
        </div>

        <div className="flex flex-col items-center">
          <Hand kind={playerShown} phase={phase} result={result} />
          <span className="text-[11px] font-semibold text-white/80 -mt-1">Вы · {label(playerShown)}</span>
        </div>
      </div>
      <WinFx win={win} />
    </GameShell>
  );
}
