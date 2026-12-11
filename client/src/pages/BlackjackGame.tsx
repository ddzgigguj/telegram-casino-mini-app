import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useCallback, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Hand, Plus, ChevronsUp } from "lucide-react";
import { BettingPanel } from "@/components/BettingPanel";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";
import { sfx } from "@/lib/sfx";
import { GameShell, HistoryStrip, type Chip } from "@/components/gs/GameShell";
import { WinFx, type Win } from "@/components/gs/WinFx";
import { GsMark } from "@/components/gs/Logo";
import { PokerChip } from "@/components/gs/TileArt";
import { StarIcon } from "@/components/shell/StarIcon";

interface BlackjackGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type Card = {
  suit: "hearts" | "diamonds" | "clubs" | "spades";
  value: string;
  numValue: number;
};

type GameState = "betting" | "playing" | "dealer_turn" | "finished";
type GameResult = "win" | "lose" | "push" | "blackjack" | null;

interface BlackjackView {
  gameId: string;
  playerHand: Card[];
  dealerHand: Card[];
  dealerHidden: boolean;
  stake: number;
  finished: boolean;
  result: Exclude<GameResult, null> | null;
  payout: number;
  newBalance?: number;
}

const HIDDEN_CARD: Card = { suit: "spades", value: "?", numValue: 0 };


const getSuitSymbol = (suit: Card["suit"]) => {
  switch (suit) {
    case "hearts": return "♥";
    case "diamonds": return "♦";
    case "clubs": return "♣";
    case "spades": return "♠";
  }
};

const isRed = (suit: Card["suit"]) => suit === "hearts" || suit === "diamonds";

export function BlackjackGame({ balance, onBalanceChange, onBack }: BlackjackGameProps) {
  const gameConfig = starsGameConfig("blackjack");
  const { hapticFeedback, user } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();
  // Games always use USD - Stars are only for conversion, not playing
  
  const [gameState, setGameState] = useState<GameState>("betting");
  const [playerHand, setPlayerHand] = useState<Card[]>([]);
  const [dealerHand, setDealerHand] = useState<Card[]>([]);
  const [betAmount, setBetAmount] = useState(0);
  const [result, setResult] = useState<GameResult>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [showDealerCard, setShowDealerCard] = useState(false);
  const [history, setHistory] = useState<Chip[]>([]);
  const [win, setWin] = useState<Win | null>(null);

  useEffect(() => {
    setCurrentGame("blackjack");
  }, [setCurrentGame]);

  const calculateHand = useCallback((hand: Card[]): number => {
    let total = 0;
    let aces = 0;
    for (const card of hand) {
      total += card.numValue;
      if (card.value === "A") aces++;
    }
    while (total > 21 && aces > 0) {
      total -= 10;
      aces--;
    }
    return total;
  }, []);

  // G-03: the deck, the dealer's hole card and the result live on the server
  const applyView = useCallback((view: BlackjackView) => {
    setGameId(view.gameId);
    setPlayerHand(view.playerHand);
    setBetAmount(view.stake);
    if (view.dealerHidden) {
      setDealerHand([view.dealerHand[0], HIDDEN_CARD]);
      setShowDealerCard(false);
    } else {
      setDealerHand(view.dealerHand);
      setShowDealerCard(true);
    }
    if (view.newBalance !== undefined && view.newBalance !== null) onBalanceChange(view.newBalance);

    if (!view.finished) {
      setResult(null);
      setGameState("playing");
      return;
    }

    const finalResult = view.result as GameResult;
    setResult(finalResult);
    setGameState("finished");
    const tone: Chip["tone"] = finalResult === "win" || finalResult === "blackjack" ? "win" : finalResult === "push" ? "mid" : "lose";
    setHistory((prev) => [{ label: finalResult === "blackjack" ? "BJ" : finalResult === "win" ? "Победа" : finalResult === "push" ? "Пуш" : "Проигрыш", tone }, ...prev].slice(0, 20));
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });

    if (finalResult === "win" || finalResult === "blackjack") {
      hapticFeedback("heavy");
      sfx.bigWin();
      setWin({ id: Date.now(), amount: view.payout, mult: view.stake ? view.payout / view.stake : undefined });
    } else if (finalResult === "push") {
      sfx.coin();
    } else {
      hapticFeedback("heavy");
      sfx.lose();
    }
  }, [hapticFeedback, onBalanceChange, queryClient]);

  // Resume an unfinished hand after a reload
  useEffect(() => {
    let cancelled = false;
    fetch("/api/games/blackjack/active")
      .then((res) => (res.ok ? res.json() : null))
      .then((view) => { if (!cancelled && view) applyView(view); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [applyView]);

  const showError = (error: any, fallback: string) => {
    toast({ title: t("error"), description: error?.message || fallback, variant: "destructive" });
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
  };

  const startMutation = useMutation({
    mutationFn: async (amount: number) => {
      const response = await apiRequest("POST", "/api/games/blackjack/start", { amount, currency: "stars" });
      return response.json() as Promise<BlackjackView>;
    },
    onSuccess: (view) => {
      sfx.card();
      hapticFeedback("medium");
      applyView(view);
    },
    onError: (error) => showError(error, `${t("failedToStart")}. ${t("tryAgain")}`),
  });

  const actionMutation = useMutation({
    mutationFn: async (action: "hit" | "stand" | "double") => {
      const response = await apiRequest("POST", `/api/games/blackjack/${action}`, { gameId });
      return response.json() as Promise<BlackjackView>;
    },
    onSuccess: (view) => applyView(view),
    onError: (error) => {
      setGameState("playing");
      showError(error, t("failedToDouble"));
    },
  });
  const finishMutation = actionMutation;

  const hit = () => {
    if (gameState !== "playing" || actionMutation.isPending) return;
    hapticFeedback("light");
    sfx.card();
    actionMutation.mutate("hit");
  };

  const stand = () => {
    if (gameState !== "playing" || actionMutation.isPending) return;
    hapticFeedback("medium");
    sfx.card();
    setGameState("dealer_turn");
    actionMutation.mutate("stand");
  };

  const doubleDown = () => {
    if (gameState !== "playing" || playerHand.length !== 2 || actionMutation.isPending) return;
    if (balance < betAmount) {
      toast({ title: t("insufficientFunds"), description: t("cannotDouble"), variant: "destructive" });
      return;
    }
    hapticFeedback("medium");
    sfx.chips();
    setGameState("dealer_turn");
    actionMutation.mutate("double");
  };

  const resetGame = () => {
    setGameState("betting");
    setPlayerHand([]);
    setDealerHand([]);
    setBetAmount(0);
    setResult(null);
    setShowDealerCard(false);
    setGameId(null);
    setWin(null);
  };

  const startGame = (amount: number) => {
    sfx.chips();
    startMutation.mutate(amount);
  };

  const playerTotal = playerHand.length > 0 ? calculateHand(playerHand) : 0;
  const dealerTotal = dealerHand.length > 0
    ? (showDealerCard ? calculateHand(dealerHand) : calculateHand([dealerHand[0]]))
    : 0;
  const busy = actionMutation.isPending || gameState === "dealer_turn";

  const resultText = result === "blackjack" ? "БЛЭКДЖЕК!" : result === "win" ? t("youWon") : result === "push" ? "Ничья" : result === "lose" ? t("youLost") : "";
  const resultCls = result === "win" || result === "blackjack" ? "bg-[#3df0a2] text-[#04301d]" : result === "push" ? "bg-[#ffce6b] text-[#3a1c02]" : "bg-[#ff4f81] text-white";

  const ActionBtn = ({ onClick, disabled, icon, label, testId, tone }: { onClick: () => void; disabled?: boolean; icon: React.ReactNode; label: string; testId: string; tone: string }) => (
    <button onClick={onClick} disabled={disabled} className="h-16 rounded-2xl flex flex-col items-center justify-center gap-0.5 font-display font-bold text-[13px] text-white transition-transform active:scale-95 disabled:opacity-40" style={{ background: tone, boxShadow: "inset 0 1.5px 0 rgba(255,255,255,.35), inset 0 -4px 0 rgba(0,0,0,.25)" }} data-testid={testId}>
      {icon}{label}
    </button>
  );

  const dock =
    gameState === "playing" || gameState === "dealer_turn" ? (
      <div className="grid grid-cols-3 gap-2">
        <ActionBtn onClick={hit} disabled={busy} icon={<Plus className="w-5 h-5" strokeWidth={3} />} label="Взять" testId="button-hit" tone="linear-gradient(180deg,#9b7bff,#6436d6)" />
        <ActionBtn onClick={stand} disabled={busy} icon={<Hand className="w-5 h-5" />} label="Хватит" testId="button-stand" tone="linear-gradient(180deg,#ff7a9c,#d6245a)" />
        <ActionBtn onClick={doubleDown} disabled={busy || playerHand.length !== 2 || balance < betAmount} icon={<ChevronsUp className="w-5 h-5" />} label="Удвоить" testId="button-double" tone="linear-gradient(180deg,#ffd77a,#e58f1d)" />
      </div>
    ) : gameState === "finished" ? (
      <button className="gs-cta" onClick={() => { hapticFeedback("light"); resetGame(); }} data-testid="button-play-again">{t("playAgain")}</button>
    ) : (
      <BettingPanel balance={balance} minBet={gameConfig.minBet} maxBet={gameConfig.maxBet} onBet={startGame} isPlaying={startMutation.isPending} buttonText={startMutation.isPending ? t("dealing") : t("deal")} />
    );

  return (
    <GameShell
      title={t("blackjackTitle")}
      game="blackjack"
      balance={balance}
      onBack={onBack}
      testId="page-blackjack-game"
      scene="radial-gradient(120% 75% at 50% 42%, #0f6b4d 0%, #0a4a37 40%, #072a22 72%, #0f0821 100%)"
      dock={dock}
    >
      <HistoryStrip items={history} empty="Блэкджек платит 3 к 2" />
      <div className="relative flex-1 min-h-0">
        {/* felt print */}
        <svg viewBox="0 0 400 400" preserveAspectRatio="xMidYMid meet" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
          <defs><path id="bj-arc" d="M60 214Q200 120 340 214" /></defs>
          <path d="M30 228Q200 100 370 228" fill="none" stroke="#e9b64e" strokeWidth="3" opacity=".75" />
          <path d="M52 240Q200 128 348 240" fill="none" stroke="#e9b64e" strokeWidth="1.2" opacity=".55" />
          <text fontFamily="Unbounded Variable" fontWeight="700" fontSize="10.5" fill="#f3cf7c" opacity=".85" letterSpacing="1"><textPath href="#bj-arc" startOffset="50%" textAnchor="middle">БЛЭКДЖЕК ПЛАТИТ 3:2</textPath></text>
        </svg>
        <div className="absolute left-1/2 top-[60%] -translate-x-1/2 -translate-y-1/2 opacity-20 pointer-events-none"><GsMark className="w-16 h-16" /></div>

        {/* shoe */}
        <div className="absolute right-3 top-2 w-14 h-[74px] rounded-xl pointer-events-none" style={{ background: "linear-gradient(180deg,#2a1c4c,#140c2a)", boxShadow: "inset 0 1px 0 rgba(255,255,255,.2), 0 6px 14px rgba(0,0,0,.4)" }}>
          <div className="absolute inset-1.5 rounded-lg"><CardBack /></div>
        </div>

        {/* dealer */}
        <div className="absolute inset-x-0 top-2 flex flex-col items-center">
          <Score label={t("dealer")} value={dealerHand.length ? (showDealerCard ? dealerTotal : `${dealerTotal}+?`) : null} />
          <Hand3 cards={dealerHand} hiddenIndex={showDealerCard ? -1 : 1} from="dealer" />
        </div>

        {/* player */}
        <div className="absolute inset-x-0 bottom-3 flex flex-col items-center">
          <Hand3 cards={playerHand} hiddenIndex={-1} from="player" />
          <div className="flex items-center gap-3 mt-1">
            <Score label="Вы" value={playerHand.length ? playerTotal : null} tone={playerTotal > 21 ? "bust" : playerTotal === 21 ? "gold" : undefined} />
            {betAmount > 0 && (
              <motion.div initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="flex items-center gap-1.5 pl-1 pr-2.5 py-1 rounded-full bg-black/45">
                <svg viewBox="-24 -26 48 52" className="w-7 h-7"><PokerChip x={0} y={4} r={19} c="#6a35e0" squash={0.8} /><PokerChip x={0} y={-4} r={19} squash={0.8} /></svg>
                <span className="font-display font-bold text-sm text-white tabular-nums">{formatStars(betAmount)}</span><StarIcon className="w-4 h-4" />
              </motion.div>
            )}
          </div>
        </div>

        <AnimatePresence>
          {result && (
            <motion.div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <motion.span initial={{ scale: 0.3, rotate: -6 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 320, damping: 14 }} className={`px-5 py-2 rounded-2xl font-display font-black text-2xl shadow-2xl ${resultCls}`} data-testid="text-result">
                {resultText}
              </motion.span>
            </motion.div>
          )}
          {gameState === "dealer_turn" && (
            <motion.div className="absolute inset-x-0 top-[46%] z-20 flex justify-center pointer-events-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <span className="px-3 py-1 rounded-full bg-black/55 text-white text-xs font-bold">{t("dealerTurn")}…</span>
            </motion.div>
          )}
        </AnimatePresence>
        <WinFx win={win} />
      </div>
    </GameShell>
  );
}

function Score({ label, value, tone }: { label: string; value: number | string | null; tone?: "bust" | "gold" }) {
  return (
    <div className="inline-flex items-center gap-1.5 rounded-full bg-black/45 pl-3 pr-1 py-1 mb-1.5">
      <span className="text-[11px] font-semibold text-white/75">{label}</span>
      <span className={`min-w-[28px] text-center px-1.5 py-0.5 rounded-full font-display font-bold text-xs ${tone === "bust" ? "bg-[#ff4f81] text-white" : tone === "gold" ? "bg-[#ffce6b] text-[#3a1c02]" : "bg-white text-[#21163d]"}`}>{value ?? "—"}</span>
    </div>
  );
}

function CardBack() {
  return (
    <div className="w-full h-full rounded-[inherit] overflow-hidden flex items-center justify-center" style={{ background: "repeating-linear-gradient(45deg,#5b2fd0 0 6px,#4a22b3 6px 12px)", boxShadow: "inset 0 0 0 3px #fff" }}>
      <GsMark className="w-3/5 h-3/5" />
    </div>
  );
}

function CardFace({ card }: { card: Card }) {
  const red = isRed(card.suit);
  const sym = getSuitSymbol(card.suit);
  return (
    <div className={`w-full h-full rounded-[inherit] bg-[#fffaf0] flex flex-col justify-between p-1.5 font-display ${red ? "text-[#e0234f]" : "text-[#21163d]"}`} style={{ boxShadow: "inset 0 0 0 1px rgba(0,0,0,.08)" }}>
      <div className="leading-none"><div className="text-[17px] font-extrabold">{card.value}</div><div className="text-sm">{sym}</div></div>
      <div className="self-center text-[34px] leading-none -mt-3">{sym}</div>
      <div className="leading-none rotate-180 self-end"><div className="text-[17px] font-extrabold">{card.value}</div></div>
    </div>
  );
}

function Hand3({ cards, hiddenIndex, from }: { cards: Card[]; hiddenIndex: number; from: "dealer" | "player" }) {
  const n = cards.length;
  return (
    <div className="relative h-[112px] flex justify-center" style={{ width: Math.max(80, 76 + (n - 1) * 34) }}>
      {cards.map((card, i) => {
        const hidden = i === hiddenIndex;
        const off = (i - (n - 1) / 2) * 34;
        return (
          <motion.div
            key={`${from}-${i}`}
            className="absolute top-0 w-[76px] h-[108px] rounded-[10px] [perspective:700px]"
            initial={{ x: 150, y: from === "dealer" ? -40 : -260, rotate: 25, opacity: 0 }}
            animate={{ x: off, y: Math.abs(off) * 0.12, rotate: (i - (n - 1) / 2) * 4, opacity: 1 }}
            transition={{ type: "spring", stiffness: 210, damping: 22, delay: i < 2 ? i * 0.12 + (from === "dealer" ? 0.06 : 0) : 0 }}
            style={{ left: "50%", marginLeft: -38, zIndex: i }}
          >
            <motion.div className="relative w-full h-full rounded-[10px] [transform-style:preserve-3d] shadow-[0_8px_16px_rgba(0,0,0,.4)]" initial={false} animate={{ rotateY: hidden ? 180 : 0 }} transition={{ duration: 0.5 }}>
              <div className="absolute inset-0 rounded-[10px] [backface-visibility:hidden]">{card.value === "?" ? <CardBack /> : <CardFace card={card} />}</div>
              <div className="absolute inset-0 rounded-[10px] [backface-visibility:hidden] [transform:rotateY(180deg)]"><CardBack /></div>
            </motion.div>
          </motion.div>
        );
      })}
    </div>
  );
}
