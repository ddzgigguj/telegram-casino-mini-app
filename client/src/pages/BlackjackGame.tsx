import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useCallback, useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GameHeader } from "@/components/GameHeader";
import { BettingPanel } from "@/components/BettingPanel";
import { Button } from "@/components/ui/button";
import { useTelegram } from "@/components/TelegramProvider";
import { gamesConfig } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";
import { formatCurrencyAmount } from "@/components/CurrencyProvider";

import gameBg from "@/assets/blackjack/gamebg.png";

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

const getSuitColor = (suit: Card["suit"]) => {
  return suit === "hearts" || suit === "diamonds" ? "text-red-600" : "text-gray-800";
};

export function BlackjackGame({ balance, onBalanceChange, onBack }: BlackjackGameProps) {
  const gameConfig = gamesConfig.find((g) => g.id === "blackjack")!;
  const { hapticFeedback, user } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame, playSound } = useAudio();
  const { t } = useLanguage();
  // Games always use USD - Stars are only for conversion, not playing
  
  const [gameState, setGameState] = useState<GameState>("betting");
  const [playerHand, setPlayerHand] = useState<Card[]>([]);
  const [dealerHand, setDealerHand] = useState<Card[]>([]);
  const [betAmount, setBetAmount] = useState(0);
  const [result, setResult] = useState<GameResult>(null);
  const [gameId, setGameId] = useState<string | null>(null);
  const [showDealerCard, setShowDealerCard] = useState(false);
  const [history, setHistory] = useState<{ result: GameResult; payout: number }[]>([]);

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
    setHistory((prev) => [{ result: finalResult, payout: view.payout }, ...prev.slice(0, 9)]);
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });

    if (finalResult === "win" || finalResult === "blackjack") {
      hapticFeedback("heavy");
      playSound("win");
      toast({ title: t("youWon"), description: formatCurrencyAmount(view.payout, "usd", true) });
    } else if (finalResult === "push") {
      toast({ title: t("tie"), description: t("betReturned") });
    } else {
      hapticFeedback("heavy");
      playSound("lose");
    }
  }, [hapticFeedback, onBalanceChange, playSound, queryClient, t, toast]);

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
      const response = await apiRequest("POST", "/api/games/blackjack/start", { amount, currency: "usd" });
      return response.json() as Promise<BlackjackView>;
    },
    onSuccess: (view) => {
      playSound("cardDeal");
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
    playSound("cardDeal");
    actionMutation.mutate("hit");
  };

  const stand = () => {
    if (gameState !== "playing" || actionMutation.isPending) return;
    hapticFeedback("medium");
    playSound("cardFlip");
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
    playSound("chips");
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
  };

  const startGame = (amount: number) => {
    playSound("bet");
    startMutation.mutate(amount);
  };

  const renderCard = (card: Card, hidden = false, index = 0) => {
    if (hidden) {
      return (
        <div
          key={`hidden-${index}`}
          className="w-16 h-24 sm:w-20 sm:h-28 bg-gradient-to-br from-indigo-600 via-purple-600 to-indigo-800 rounded-xl border-2 border-indigo-400/50 flex items-center justify-center shadow-xl flex-shrink-0 transform transition-all duration-300"
          style={{ marginLeft: index > 0 ? '-2rem' : 0 }}
        >
          <div className="w-10 h-14 sm:w-12 sm:h-16 rounded-lg border-2 border-indigo-300/30 bg-gradient-to-br from-indigo-500/50 to-purple-500/50 flex items-center justify-center">
            <span className="text-2xl font-bold text-indigo-200">?</span>
          </div>
        </div>
      );
    }
    
    return (
      <div
        key={`${card.suit}-${card.value}-${index}`}
        className={`w-16 h-24 sm:w-20 sm:h-28 bg-gradient-to-br from-white to-gray-100 rounded-xl border-2 border-gray-200 shadow-xl flex flex-col items-center justify-between p-2 flex-shrink-0 transform transition-all duration-300 hover:scale-105 ${getSuitColor(card.suit)}`}
        style={{ 
          marginLeft: index > 0 ? '-2rem' : 0,
          animationDelay: `${index * 100}ms` 
        }}
      >
        <div className="text-left w-full">
          <div className="text-sm sm:text-lg font-black leading-none">{card.value}</div>
          <div className="text-lg sm:text-xl leading-none">{getSuitSymbol(card.suit)}</div>
        </div>
        <div className="text-3xl sm:text-4xl font-bold">{getSuitSymbol(card.suit)}</div>
        <div className="text-right w-full rotate-180">
          <div className="text-sm sm:text-lg font-black leading-none">{card.value}</div>
          <div className="text-lg sm:text-xl leading-none">{getSuitSymbol(card.suit)}</div>
        </div>
      </div>
    );
  };

  const playerTotal = playerHand.length > 0 ? calculateHand(playerHand) : 0;
  const dealerTotal = dealerHand.length > 0 
    ? (showDealerCard ? calculateHand(dealerHand) : calculateHand([dealerHand[0]]))
    : 0;

  return (
    <div 
      className="h-screen flex flex-col overflow-hidden"
      style={{
        backgroundImage: `url(${gameBg})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center'
      }}
      data-testid="page-blackjack-game"
    >
      <GameHeader title={t("blackjackTitle")} balance={balance} onBack={onBack} gameType="blackjack" schemaGameType="blackjack" />

      <main className="flex-1 flex flex-col p-2 gap-2 overflow-hidden">
        <div className="flex gap-1.5 overflow-x-auto hide-scrollbar py-1 flex-shrink-0">
          {history.map((h, i) => (
            <span
              key={i}
              className={`px-2 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${
                h.result === "win" || h.result === "blackjack"
                  ? "bg-emerald-500/30 text-emerald-300 border border-emerald-500/50"
                  : h.result === "push"
                  ? "bg-yellow-500/30 text-yellow-300 border border-yellow-500/50"
                  : "bg-red-500/30 text-red-300 border border-red-500/50"
              }`}
              data-testid={`history-item-${i}`}
            >
              {h.result?.toUpperCase()}
            </span>
          ))}
          {history.length === 0 && (
            <span className="text-sm text-white/60">{t("noHistory")}</span>
          )}
        </div>

        <div className="flex-1 relative rounded-2xl overflow-hidden min-h-0 bg-gradient-to-b from-green-900/80 to-green-950/90 border border-green-600/30">
          <div className="absolute inset-0 opacity-10" style={{
            backgroundImage: `radial-gradient(circle at 2px 2px, white 1px, transparent 0)`,
            backgroundSize: "24px 24px"
          }} />

          <div className="relative h-full flex flex-col justify-between p-4">
            <div className="text-center pt-2">
              <div className="inline-flex items-center gap-2 bg-black/40 backdrop-blur-sm rounded-full px-4 py-2 mb-4">
                <span className="text-green-200 text-sm font-medium">{t("dealer")}</span>
                {dealerHand.length > 0 && (
                  <span className="bg-green-600/50 text-white text-sm font-bold px-2 py-0.5 rounded-full">
                    {showDealerCard ? dealerTotal : "?"}
                  </span>
                )}
              </div>
              <div className="flex justify-center items-center min-h-[120px]">
                {dealerHand.map((card, i) => renderCard(card, i === 1 && !showDealerCard, i))}
              </div>
            </div>

            {result && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
                <div className={`
                  px-8 py-4 rounded-2xl text-2xl sm:text-3xl font-black animate-in zoom-in duration-300 shadow-2xl
                  ${result === "win" || result === "blackjack" 
                    ? "bg-gradient-to-r from-emerald-500 to-green-500 text-white border-2 border-emerald-300" 
                    : result === "push" 
                    ? "bg-gradient-to-r from-yellow-500 to-amber-500 text-white border-2 border-yellow-300"
                    : "bg-gradient-to-r from-red-500 to-rose-500 text-white border-2 border-red-300"}
                `}>
                  {result === "blackjack" ? "BLACKJACK!" :
                   result === "win" ? t("youWon") :
                   result === "push" ? t("tie") :
                   t("youLost")}
                </div>
              </div>
            )}

            <div className="text-center pb-4 mt-auto">
              <div className="flex justify-center items-center min-h-[120px] mb-4">
                {playerHand.map((card, i) => renderCard(card, false, i))}
              </div>
              <div className="inline-flex items-center gap-2 bg-black/40 backdrop-blur-sm rounded-full px-4 py-2">
                <span className="text-green-200 text-sm font-medium">Вы</span>
                {playerHand.length > 0 && (
                  <span className={`text-sm font-bold px-2 py-0.5 rounded-full ${
                    playerTotal > 21 
                      ? "bg-red-500 text-white" 
                      : playerTotal === 21 
                      ? "bg-yellow-500 text-black" 
                      : "bg-green-600/50 text-white"
                  }`}>
                    {playerTotal}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {gameState === "playing" && (
          <div className="grid grid-cols-3 gap-3">
            <Button
              variant="secondary"
              className="h-14 text-lg font-bold bg-gradient-to-b from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-500 text-white border-none"
              onClick={hit}
              disabled={finishMutation.isPending}
              data-testid="button-hit"
            >
              {t("hit")}
            </Button>
            <Button
              className="h-14 text-lg font-bold bg-gradient-to-b from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-white border-none"
              onClick={stand}
              disabled={finishMutation.isPending}
              data-testid="button-stand"
            >
              {t("stand")}
            </Button>
            <Button
              variant="outline"
              className="h-14 text-lg font-bold bg-gradient-to-b from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-white border-none"
              onClick={doubleDown}
              disabled={finishMutation.isPending || balance < betAmount}
              data-testid="button-double"
            >
              x2
            </Button>
          </div>
        )}

        {gameState === "dealer_turn" && (
          <div className="text-center py-4 bg-black/30 backdrop-blur-sm rounded-xl">
            <div className="flex items-center justify-center gap-2">
              <div className="w-3 h-3 bg-green-400 rounded-full animate-bounce" style={{ animationDelay: "0ms" }} />
              <div className="w-3 h-3 bg-green-400 rounded-full animate-bounce" style={{ animationDelay: "150ms" }} />
              <div className="w-3 h-3 bg-green-400 rounded-full animate-bounce" style={{ animationDelay: "300ms" }} />
            </div>
            <p className="text-white/80 mt-2 font-medium">{t("dealerTurn")}</p>
          </div>
        )}

        {gameState === "finished" && (
          <Button
            className="h-14 text-lg font-bold bg-gradient-to-r from-primary to-primary/80 hover:from-primary/90 hover:to-primary/70"
            onClick={resetGame}
            data-testid="button-play-again"
          >
            {t("playAgain")}
          </Button>
        )}

        {gameState === "betting" && (
          <BettingPanel
            balance={balance}
            minBet={gameConfig.minBet}
            maxBet={gameConfig.maxBet}
            onBet={startGame}
            isPlaying={startMutation.isPending}
            buttonText={startMutation.isPending ? t("dealing") : t("deal")}
          />
        )}
      </main>
    </div>
  );
}
