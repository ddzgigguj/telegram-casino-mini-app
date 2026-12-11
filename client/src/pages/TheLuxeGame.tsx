import { formatStars } from "@/lib/stars";
import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useRef, useEffect, useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTelegram } from "@/components/TelegramProvider";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { Minus, Plus, Zap, RotateCcw, Menu, Info, Home, Volume2, Music, X } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

import { SlotSymbol } from "@/components/gs/SlotSymbols";
import { GameHeader } from "@/components/GameHeader";

interface TheLuxeGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

const REEL_COUNT = 5;
const ROWS = 4;

const SYMBOLS = [
  { id: "diamond_suit", name: "Лимон", payout: [0, 0, 1.4, 3.5, 7] },
  { id: "club_suit", name: "Слива", payout: [0, 0, 1.4, 3.5, 7] },
  { id: "spade_suit", name: "Апельсин", payout: [0, 0, 1.4, 3.5, 7] },
  { id: "heart_suit", name: "Вишня", payout: [0, 0, 1.4, 3.5, 7] },
  { id: "dice", name: "Виноград", payout: [0, 0, 3.5, 14, 35] },
  { id: "chips", name: "Арбуз", payout: [0, 0, 7, 35, 105] },
  { id: "cards", name: "Колокол", payout: [0, 0, 14, 70, 175] },
  { id: "crown", name: "BAR", payout: [0, 0, 70, 210, 700] },
  { id: "gem", name: "Семёрка", payout: [0, 0, 140, 350, 1400] },
  { id: "wild", name: "Wild", payout: [0, 0, 140, 350, 1400], isWild: true },
  { id: "scatter", name: "Бонус", payout: [0, 0, 0, 0, 0], isScatter: true },
];

type BonusMode = "none" | "black_and_gold" | "golden_hits" | "velvet_nights";

interface BonusState {
  mode: BonusMode;
  spinsRemaining: number;
  totalWin: number;
  stickyFrames: { row: number; col: number; type: "multiplier" | "jackpot"; value: number }[];
}

const MULTIPLIERS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 25, 50, 100];
const JACKPOTS = [
  { name: "MINI", value: 25, color: "#888888" },
  { name: "MAJOR", value: 100, color: "#D4AF37" },
  { name: "MEGA", value: 500, color: "#FFD700" },
  { name: "MAXWIN", value: 20000, color: "#FFD700" },
];

const PAYLINES = [
  [[0,0],[0,1],[0,2],[0,3],[0,4]],
  [[1,0],[1,1],[1,2],[1,3],[1,4]],
  [[2,0],[2,1],[2,2],[2,3],[2,4]],
  [[3,0],[3,1],[3,2],[3,3],[3,4]],
  [[0,0],[1,1],[2,2],[1,3],[0,4]],
  [[3,0],[2,1],[1,2],[2,3],[3,4]],
  [[0,0],[0,1],[1,2],[0,3],[0,4]],
  [[3,0],[3,1],[2,2],[3,3],[3,4]],
  [[1,0],[0,1],[0,2],[0,3],[1,4]],
  [[2,0],[3,1],[3,2],[3,3],[2,4]],
  [[1,0],[2,1],[3,2],[2,3],[1,4]],
  [[2,0],[1,1],[0,2],[1,3],[2,4]],
  [[0,0],[1,1],[1,2],[1,3],[0,4]],
  [[3,0],[2,1],[2,2],[2,3],[3,4]],
];

const BET_AMOUNTS = [5, 10, 25, 50, 100, 250, 350, 500, 1000, 2500, 5000]; // Stars

interface GridCell {
  symbolIndex: number;
  hasFrame: boolean;
  frameType: "multiplier" | "jackpot" | null;
  frameValue: number;
  jackpotIndex: number;
}

const SCATTER_INDEX = 10;
const WILD_INDEX = 9;

const generateRandomGrid = (bonusMode: BonusMode = "none"): GridCell[][] => {
  const grid: GridCell[][] = [];
  const REGULAR_SYMBOL_COUNT = 9;
  
  for (let row = 0; row < ROWS; row++) {
    const rowData: GridCell[] = [];
    for (let col = 0; col < REEL_COUNT; col++) {
      let symbolIndex: number;
      const rand = Math.random();
      
      if (bonusMode === "velvet_nights") {
        if (rand < 0.03) {
          symbolIndex = WILD_INDEX;
        } else {
          symbolIndex = Math.floor(Math.random() * REGULAR_SYMBOL_COUNT);
        }
      } else {
        if (rand < 0.02) {
          symbolIndex = SCATTER_INDEX;
        } else if (rand < 0.05) {
          symbolIndex = WILD_INDEX;
        } else {
          symbolIndex = Math.floor(Math.random() * REGULAR_SYMBOL_COUNT);
        }
      }
      
      const hasFrame = bonusMode === "velvet_nights" ? true : Math.random() < 0.12;
      let frameType: "multiplier" | "jackpot" | null = null;
      let frameValue = 0;
      let jackpotIndex = -1;
      
      if (hasFrame) {
        if (Math.random() < 0.90) {
          frameType = "multiplier";
          // Multipliers above 10x (25x, 50x, 100x at indices 9,10,11) only during bonus spins
          // Base game: indices 0-8 (values 2,3,4,5,6,7,8,9,10)
          // Bonus: all indices 0-11 (values 2-100)
          const multiplierPool = bonusMode !== "none" 
            ? MULTIPLIERS  // All multipliers during bonus
            : MULTIPLIERS.slice(0, 9); // Only 2-10x during base game
          frameValue = multiplierPool[Math.floor(Math.random() * multiplierPool.length)];
        } else {
          frameType = "jackpot";
          jackpotIndex = Math.floor(Math.random() * JACKPOTS.length);
          frameValue = JACKPOTS[jackpotIndex].value;
        }
      }
      
      rowData.push({ symbolIndex, hasFrame, frameType, frameValue, jackpotIndex });
    }
    grid.push(rowData);
  }
  return grid;
};

const SymbolIcon = ({ symbolId, size = 48 }: { symbolId: string; size?: number; hasFrame?: boolean }) => <SlotSymbol id={symbolId} size={size} />;

export function TheLuxeGame({ balance, onBalanceChange, onBack }: TheLuxeGameProps) {
  const { hapticFeedback, user } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame, playSound } = useAudio();
  
  const [grid, setGrid] = useState<GridCell[][]>(generateRandomGrid);
  const [displayGrid, setDisplayGrid] = useState<GridCell[][]>(generateRandomGrid);
  const [isSpinning, setIsSpinning] = useState(false);
  const [reelSpinning, setReelSpinning] = useState<boolean[]>([false, false, false, false, false]);
  const [winningCells, setWinningCells] = useState<Set<string>>(new Set());
  const [winAmount, setWinAmount] = useState(0);
  const [totalWin, setTotalWin] = useState(0);
  const [betIndex, setBetIndex] = useState(0);
  const [showBigWin, setShowBigWin] = useState(false);
  const [bigWinType, setBigWinType] = useState<string>("");
  const [turboMode, setTurboMode] = useState(false);
  const [superTurbo, setSuperTurbo] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [freeSpins, setFreeSpins] = useState(0);
  const [bonusState, setBonusState] = useState<BonusState>({
    mode: "none",
    spinsRemaining: 0,
    totalWin: 0,
    stickyFrames: [],
  });
  const [showBonusIntro, setShowBonusIntro] = useState(false);
  const [bonusIntroText, setBonusIntroText] = useState("");
  const [bonusBetAmount, setBonusBetAmount] = useState(0);
  const [startBonusSpin, setStartBonusSpin] = useState(false);
  const [bonusCountdown, setBonusCountdown] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const [winningSymbolName, setWinningSymbolName] = useState<string>("");
  const [showBonusBuy, setShowBonusBuy] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<{ index: number; name: string; payouts: number[] } | null>(null);
  
  const autoPlayRef = useRef(false);
  const betIndexRef = useRef(betIndex);
  const spinTimeouts = useRef<NodeJS.Timeout[]>([]);
  const animationInterval = useRef<NodeJS.Timeout | null>(null);
  const bonusTotalWinRef = useRef(0);
  const isPageVisibleRef = useRef(true);
  const waitingForResumeRef = useRef(false);
  const [waitingForResume, setWaitingForResume] = useState(false);

  useEffect(() => {
    waitingForResumeRef.current = waitingForResume;
  }, [waitingForResume]);

  const currentBet = BET_AMOUNTS[betIndex];

  useEffect(() => {
    const handleVisibilityChange = () => {
      const isVisible = document.visibilityState === "visible";
      isPageVisibleRef.current = isVisible;
      
      if (!isVisible && bonusState.mode !== "none" && bonusState.spinsRemaining > 0) {
        waitingForResumeRef.current = true;
        setWaitingForResume(true);
        localStorage.setItem("luxe_bonus_state", JSON.stringify({
          bonusState,
          bonusBetAmount,
          bonusTotalWin: bonusTotalWinRef.current,
        }));
      }
    };
    
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [bonusState, bonusBetAmount]);

  useEffect(() => {
    const savedState = localStorage.getItem("luxe_bonus_state");
    if (savedState) {
      try {
        const { bonusState: saved, bonusBetAmount: savedBet, bonusTotalWin } = JSON.parse(savedState);
        if (saved && saved.mode !== "none" && saved.spinsRemaining > 0) {
          setBonusState(saved);
          setBonusBetAmount(savedBet);
          bonusTotalWinRef.current = bonusTotalWin || 0;
          setFreeSpins(saved.spinsRemaining);
          setWaitingForResume(true);
        }
        localStorage.removeItem("luxe_bonus_state");
      } catch (e) {
        localStorage.removeItem("luxe_bonus_state");
      }
    }
  }, []);

  useEffect(() => {
    setCurrentGame("luxe");
    // Restore unfinished free spins after a reload
    fetch("/api/games/free-spins")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const bonus = data?.luxe_bonus;
        if (!bonus || bonus.remaining <= 0) return;
        setBonusState({
          mode: (bonus.bonusTrigger || "black_and_gold") as BonusMode,
          spinsRemaining: bonus.remaining,
          totalWin: 0,
          stickyFrames: bonus.stickyFrames || [],
        });
        setFreeSpins(bonus.remaining);
        setBonusBetAmount(bonus.betAmount);
        setWaitingForResume(true);
      })
      .catch(() => {});
    return () => {
      spinTimeouts.current.forEach(clearTimeout);
      if (animationInterval.current) clearInterval(animationInterval.current);
      autoPlayRef.current = false;
    };
  }, [setCurrentGame]);

  useEffect(() => {
    autoPlayRef.current = autoPlay;
  }, [autoPlay]);

  useEffect(() => {
    betIndexRef.current = betIndex;
  }, [betIndex]);

  useEffect(() => {
    if (startBonusSpin && bonusState.mode !== "none" && bonusState.spinsRemaining > 0 && bonusBetAmount > 0) {
      setStartBonusSpin(false);
      setTimeout(() => {
        spinMutation.mutate(bonusBetAmount);
      }, 500);
    }
  }, [startBonusSpin, bonusState.mode, bonusState.spinsRemaining, bonusBetAmount]);

  useEffect(() => {
    if (showBonusIntro) {
      setBonusCountdown(5);
      const interval = setInterval(() => {
        setBonusCountdown(prev => {
          if (prev <= 1) {
            clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [showBonusIntro]);

  const animateReels = useCallback((finalGrid: GridCell[][], onComplete: () => void) => {
    // Track which columns have stopped spinning
    const stoppedColumns = new Set<number>();
    
    setReelSpinning([true, true, true, true, true]);
    // Start with the final grid values for display (they will be obscured by animation)
    setDisplayGrid(finalGrid);
    
    const spinSpeed = superTurbo ? 30 : turboMode ? 50 : 70;
    animationInterval.current = setInterval(() => {
      setDisplayGrid(prev => {
        const newGrid = prev.map(row => [...row]);
        // Only randomize columns that are still spinning
        for (let col = 0; col < REEL_COUNT; col++) {
          if (!stoppedColumns.has(col)) {
            for (let row = 0; row < ROWS; row++) {
              newGrid[row][col] = {
                symbolIndex: Math.floor(Math.random() * 10),
                hasFrame: Math.random() < 0.3,
                frameType: Math.random() < 0.5 ? "multiplier" : null,
                frameValue: Math.random() < 0.5 ? Math.floor(Math.random() * 10) + 2 : 0,
                jackpotIndex: -1,
              };
            }
          }
        }
        return newGrid;
      });
    }, spinSpeed);

    const baseDelay = superTurbo ? 150 : turboMode ? 300 : 500;
    const reelDelay = superTurbo ? 50 : turboMode ? 100 : 150;

    for (let i = 0; i < REEL_COUNT; i++) {
      const delay = baseDelay + i * reelDelay;
      spinTimeouts.current[i] = setTimeout(() => {
        // Mark this column as stopped
        stoppedColumns.add(i);
        
        setReelSpinning(prev => {
          const newState = [...prev];
          newState[i] = false;
          return newState;
        });
        
        // Set final values for this column
        setDisplayGrid(prev => {
          const newGrid = prev.map(row => [...row]);
          for (let row = 0; row < ROWS; row++) {
            newGrid[row][i] = finalGrid[row][i];
          }
          return newGrid;
        });
        
        hapticFeedback("light");
        playSound("luxeReelStop");
        
        if (i === REEL_COUNT - 1) {
          if (animationInterval.current) {
            clearInterval(animationInterval.current);
          }
          setTimeout(onComplete, 50);
        }
      }, delay);
    }
  }, [hapticFeedback, turboMode, superTurbo, playSound]);

  const spinMutation = useMutation({
    mutationFn: async (betAmount: number) => {
      setWinAmount(0);
      setWinningCells(new Set());
      setShowBigWin(false);
      setIsSpinning(true);
      
      const isBonusSpin = bonusState.mode !== "none" && bonusState.spinsRemaining > 0;
      
      // Free spins and sticky frames are held by the server (G-05)
      const response = await apiRequest("POST", "/api/games/luxe/spin", {
        amount: betAmount,
        isBonusSpin,
        currency: "stars",
      });
      
      return { ...await response.json(), betAmount, wasBonusSpin: isBonusSpin };
    },
    onSuccess: async (data) => {
      playSound("luxeSpin");
      
      const finalGrid = data.grid || generateRandomGrid();
      setGrid(finalGrid);
      
      animateReels(finalGrid, () => {
        setIsSpinning(false);
        
        const payout = data.payout || 0;
        const winCells = new Set<string>(data.winningCells || []);
        
        setWinningCells(winCells);
        setWinAmount(payout);
        if (payout > 0) {
          setTotalWin(prev => prev + payout);
          if (data.winningPaylines && data.winningPaylines.length > 0) {
            const topWin = data.winningPaylines.sort((a: any, b: any) => b.payout - a.payout)[0];
            const symbol = SYMBOLS[topWin.symbolIndex];
            setWinningSymbolName(`${topWin.matchCount}x ${symbol.name} - ${formatStars(topWin.payout)} ★`);
          } else {
            setWinningSymbolName("");
          }
        } else {
          setWinningSymbolName("");
        }
        
        if (data.newBalance !== undefined) {
          onBalanceChange(data.newBalance);
        }
        
        if (data.bonusTrigger && data.freeSpinsAwarded > 0) {
          bonusTotalWinRef.current = 0;
          setBonusState({
            mode: data.bonusTrigger as BonusMode,
            spinsRemaining: data.freeSpinsAwarded,
            totalWin: 0,
            stickyFrames: data.initialStickyFrames || [],
          });
          setFreeSpins(data.freeSpinsAwarded);
          setBonusBetAmount(data.betAmount);
          setShowBonusIntro(true);
          
          hapticFeedback("heavy");
          playSound("luxeBonus");
          
          return;
        }
        
        if (data.wasBonusSpin) {
          bonusTotalWinRef.current += payout;
          const newTotalWin = bonusTotalWinRef.current;
          // The server is the source of truth for the number of free spins left
          const finalSpinsRemaining: number = data.freeSpinsRemaining ?? 0;
          
          // Use updated sticky frames from server for super bonus frame doubling
          // If updatedStickyFrames is null/undefined, keep existing frames (no change)
          const newStickyFrames = data.updatedStickyFrames !== null && data.updatedStickyFrames !== undefined
            ? data.updatedStickyFrames
            : bonusState.stickyFrames;
          
          setBonusState(prev => ({
            ...prev,
            spinsRemaining: finalSpinsRemaining,
            totalWin: newTotalWin,
            stickyFrames: newStickyFrames,
          }));
          setFreeSpins(finalSpinsRemaining);
          
          if (finalSpinsRemaining <= 0) {
            setTimeout(() => {
              setBigWinType(`ИТОГО: ${formatStars(newTotalWin)} ★`);
              setShowBigWin(true);
              setTimeout(() => {
                setShowBigWin(false);
                bonusTotalWinRef.current = 0;
                setBonusState({
                  mode: "none",
                  spinsRemaining: 0,
                  totalWin: 0,
                  stickyFrames: [],
                });
              }, 3000);
            }, 500);
            return;
          }
        }
        
        if (payout > 0) {
          hapticFeedback("heavy");
          
          const multiplier = payout / data.betAmount;
          // Only show MAX WIN for truly massive wins (5000x or more) or if MAXWIN jackpot was hit
          if (multiplier >= 5000) {
            playSound("luxeJackpot");
            setBigWinType("МАКС. ВЫИГРЫШ");
            setShowBigWin(true);
            setTimeout(() => setShowBigWin(false), 4000);
          } else if (multiplier >= 500) {
            playSound("luxeJackpot");
            setBigWinType("МЕГА ВЫИГРЫШ");
            setShowBigWin(true);
            setTimeout(() => setShowBigWin(false), 3000);
          } else if (multiplier >= 50) {
            playSound("luxeBigWin");
            setBigWinType("КРУПНЫЙ ВЫИГРЫШ");
            setShowBigWin(true);
            setTimeout(() => setShowBigWin(false), 2500);
          } else {
            playSound("luxeWin");
          }
        }
        
        queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
        
        if (data.wasBonusSpin && (data.freeSpinsRemaining ?? 0) > 0) {
          if (!isPageVisibleRef.current || waitingForResumeRef.current) {
            setWaitingForResume(true);
            return;
          }
          setTimeout(() => {
            if (isPageVisibleRef.current && !waitingForResumeRef.current) {
              spinMutation.mutate(data.betAmount);
            } else {
              setWaitingForResume(true);
            }
          }, superTurbo ? 300 : turboMode ? 600 : 1000);
          return;
        }
        
        if (autoPlayRef.current) {
          const nextBetAmount = BET_AMOUNTS[betIndexRef.current];
          const newBalance = data.newBalance ?? balance;
          if (newBalance >= nextBetAmount) {
            setTimeout(() => {
              if (autoPlayRef.current) {
                spinMutation.mutate(nextBetAmount);
              }
            }, superTurbo ? 300 : turboMode ? 600 : 1000);
          } else {
            setAutoPlay(false);
            toast({
              title: "Автоигра остановлена",
              description: "Недостаточно звёзд",
            });
          }
        }
      });
    },
    onError: () => {
      setIsSpinning(false);
      setReelSpinning([false, false, false, false, false]);
      setAutoPlay(false);
      toast({
        title: "Ошибка",
        description: "Спин не прошёл. Попробуйте ещё раз.",
        variant: "destructive",
      });
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
    },
  });

  const spin = (betAmount: number) => {
    if (spinMutation.isPending || isSpinning) return;
    if (balance < betAmount) {
      toast({
        title: "Недостаточно звёзд",
        description: "Пополните баланс",
        variant: "destructive"
      });
      setAutoPlay(false);
      return;
    }
    hapticFeedback("medium");
    playSound("luxeCoinDrop");
    spinMutation.mutate(betAmount);
  };

  const bonusBuyMutation = useMutation({
    mutationFn: async ({ bonusType }: { bonusType: "regular" | "super" }) => {
      const response = await apiRequest("POST", "/api/games/luxe/buy-bonus", {
        betAmount: currentBet,
        bonusType,
        currency: "stars",
      });
      return response.json();
    },
    onSuccess: (data) => {
      if (data.success) {
        onBalanceChange(data.newBalance);
        setShowBonusBuy(false);
        
        bonusTotalWinRef.current = 0;
        setBonusState({
          mode: data.bonusTrigger as BonusMode,
          spinsRemaining: data.freeSpinsAwarded,
          totalWin: 0,
          stickyFrames: data.initialStickyFrames || [],
        });
        setFreeSpins(data.freeSpinsAwarded);
        setBonusBetAmount(data.betAmount);
        setShowBonusIntro(true);
        
        hapticFeedback("heavy");
        playSound("luxeBonus");
        
        toast({
          title: "Бонус куплен!",
          description: `Фриспинов: ${data.freeSpinsAwarded}`,
        });
      }
    },
    onError: (error: any) => {
      toast({
        title: "Не удалось купить",
        description: error?.message || "Недостаточно звёзд",
        variant: "destructive",
      });
    },
  });

  const buyBonus = (bonusType: "regular" | "super") => {
    const cost = bonusType === "super" ? currentBet * 300 : currentBet * 100;
    if (balance < cost) {
      toast({
        title: "Недостаточно звёзд",
        description: `Нужно ${formatStars(cost)} ★ для покупки бонуса`,
        variant: "destructive",
      });
      return;
    }
    hapticFeedback("heavy");
    bonusBuyMutation.mutate({ bonusType });
  };

  return (
    <div 
      className="h-screen flex flex-col overflow-hidden relative"
      style={{ 
        background: 'radial-gradient(120% 70% at 50% 30%, #3a1d6e 0%, #1a0d38 55%, #0f0821 100%)',
      }}
      data-testid="page-luxe-game"
    >
      <div 
        className="absolute inset-0 pointer-events-none opacity-30"
        style={{
          background: `
            radial-gradient(ellipse at 20% 20%, rgba(212,175,55,0.3) 0%, transparent 50%),
            radial-gradient(ellipse at 80% 80%, rgba(212,175,55,0.2) 0%, transparent 50%),
            radial-gradient(ellipse at 50% 0%, rgba(255,215,0,0.15) 0%, transparent 40%)
          `
        }}
      />
      
      <div className="relative z-10"><GameHeader title="Люкс Слоты" balance={balance} onBack={onBack} gameType="luxe" schemaGameType="luxe" /></div>

      <div className="relative z-10 flex justify-around px-2 py-2 bg-gradient-to-b from-[#1c1236] to-transparent">
        {JACKPOTS.map((jp) => (
          <div key={jp.name} className="text-center">
            <div 
              className="text-[10px] font-bold tracking-wider"
              style={{ color: jp.color }}
            >
              {jp.name}
            </div>
            <div className="text-white text-xs font-bold">
              {formatStars(jp.value * currentBet)} ★
            </div>
          </div>
        ))}
      </div>

      <main className="flex-1 flex flex-col items-center justify-center p-2 relative z-10">
        <div 
          className="relative w-full max-w-md aspect-[5/4] rounded-lg overflow-hidden"
          style={{
            background: 'linear-gradient(180deg, #1c1236 0%, #140b2a 100%)',
            border: '3px solid',
            borderImage: 'linear-gradient(180deg, #FFD700 0%, #B8860B 50%, #8B7355 100%) 1',
            boxShadow: '0 0 30px rgba(212,175,55,0.2), inset 0 0 50px rgba(0,0,0,0.8)'
          }}
        >
          <div 
            className="absolute inset-0 grid grid-cols-5 gap-1 p-2"
          >
            {[0, 1, 2, 3, 4].map((col) => (
              <div key={col} className="flex flex-col gap-1">
                {[0, 1, 2, 3].map((row) => {
                  const cell = displayGrid[row]?.[col];
                  if (!cell) return null;
                  
                  const symbolData = SYMBOLS[cell.symbolIndex];
                  const isWinning = winningCells.has(`${row}-${col}`) && !isSpinning;
                  
                  return (
                    <motion.div
                      key={`${row}-${col}`}
                      className="relative flex-1 flex items-center justify-center rounded-sm overflow-hidden cursor-pointer"
                      animate={isWinning ? { scale: [1, 1.08, 1] } : {}}
                      transition={{ duration: 0.5, repeat: isWinning ? Infinity : 0 }}
                      onClick={() => {
                        if (!isSpinning && symbolData) {
                          setSelectedSymbol({
                            index: cell.symbolIndex,
                            name: symbolData.name,
                            payouts: symbolData.payout.map(p => p * currentBet)
                          });
                          hapticFeedback("light");
                        }
                      }}
                      style={{
                        background: cell.hasFrame 
                          ? 'linear-gradient(135deg, rgba(212,175,55,0.15) 0%, rgba(139,115,85,0.1) 100%)'
                          : 'linear-gradient(180deg, #2c1b55 0%, #1b1038 100%)',
                        border: cell.hasFrame 
                          ? '2px solid #D4AF37' 
                          : '1px solid rgba(255,255,255,.06)',
                        boxShadow: cell.hasFrame 
                          ? '0 0 15px rgba(212,175,55,0.4), inset 0 0 10px rgba(212,175,55,0.1)' 
                          : 'none'
                      }}
                    >
                      {cell.hasFrame && cell.frameType === "multiplier" && (
                        <div 
                          className="absolute bottom-0 right-0 px-1 text-[9px] font-bold z-10"
                          style={{ 
                            color: '#D4AF37',
                            textShadow: '0 0 5px rgba(212,175,55,0.8)'
                          }}
                        >
                          {cell.frameValue}x
                        </div>
                      )}
                      
                      <div
                        key={reelSpinning[col] ? "spin" : "land"}
                        className={`w-full h-full flex items-center justify-center p-0.5 ${reelSpinning[col] ? "gs-reel-spin" : "gs-reel-land"}`}
                        style={{ animationDelay: reelSpinning[col] ? `${-row * 0.03}s` : `${row * 0.03}s` }}
                      >
                        <SymbolIcon 
                          symbolId={symbolData?.id || "gem"} 
                          size={42} 
                          hasFrame={cell.hasFrame}
                        />
                      </div>
                      
                      {isWinning && (
                        <motion.div 
                          className="absolute inset-0 pointer-events-none"
                          animate={{ opacity: [0, 0.4, 0] }}
                          transition={{ duration: 0.6, repeat: Infinity }}
                          style={{ background: 'radial-gradient(circle, rgba(212,175,55,0.5) 0%, transparent 70%)' }}
                        />
                      )}
                    </motion.div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Symbol Info Popup */}
        <AnimatePresence>
          {selectedSymbol && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/70"
              onClick={() => setSelectedSymbol(null)}
              data-testid="modal-symbol-info-overlay"
            >
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.8, opacity: 0 }}
                className="bg-[#1c1236] border-2 border-[#D4AF37] rounded-lg p-4 mx-4 max-w-xs w-full"
                onClick={(e) => e.stopPropagation()}
                data-testid="modal-symbol-info"
              >
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-3">
                    <SymbolIcon symbolId={SYMBOLS[selectedSymbol.index]?.id || "gem"} size={48} />
                    <div>
                      <div className="text-lg font-bold text-[#D4AF37]" data-testid="text-symbol-name">{selectedSymbol.name}</div>
                      <div className="text-xs text-white/50" data-testid="text-current-bet">Ставка: {formatStars(currentBet)} ★</div>
                    </div>
                  </div>
                  <button 
                    onClick={() => setSelectedSymbol(null)}
                    className="p-1 text-white/50 hover:text-white"
                    data-testid="button-close-symbol-info"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
                
                <div className="space-y-2">
                  <div className="text-xs text-white/50 uppercase tracking-wider mb-2">Выплаты</div>
                  {selectedSymbol.payouts[2] > 0 && (
                    <div className="flex justify-between items-center bg-[#2a1c4c] rounded px-3 py-2" data-testid="text-payout-3x">
                      <span className="text-white">3x</span>
                      <span className="text-[#D4AF37] font-bold">{formatStars(selectedSymbol.payouts[2])} ★</span>
                    </div>
                  )}
                  {selectedSymbol.payouts[3] > 0 && (
                    <div className="flex justify-between items-center bg-[#2a1c4c] rounded px-3 py-2" data-testid="text-payout-4x">
                      <span className="text-white">4x</span>
                      <span className="text-[#D4AF37] font-bold">{formatStars(selectedSymbol.payouts[3])} ★</span>
                    </div>
                  )}
                  {selectedSymbol.payouts[4] > 0 && (
                    <div className="flex justify-between items-center bg-[#2a1c4c] rounded px-3 py-2" data-testid="text-payout-5x">
                      <span className="text-white">5x</span>
                      <span className="text-[#D4AF37] font-bold">{formatStars(selectedSymbol.payouts[4])} ★</span>
                    </div>
                  )}
                  {selectedSymbol.payouts[2] === 0 && selectedSymbol.payouts[3] === 0 && selectedSymbol.payouts[4] === 0 && (
                    <div className="text-center text-white/50 py-2" data-testid="text-no-payout">
                      {selectedSymbol.name === "Фриспины" ? "3+ символа запускают фриспины" : "Без прямой выплаты"}
                    </div>
                  )}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="w-full max-w-md mt-3 flex items-center justify-between gap-2">
          <button
            onClick={() => setShowMenu(!showMenu)}
            className="w-10 h-10 rounded flex items-center justify-center bg-[#1c1236] border border-white/10 hover:bg-[#2a1c4c]"
            data-testid="button-menu"
          >
            <Menu className="w-5 h-5 text-white/70" />
          </button>
          
          <div className="flex-1 flex justify-center gap-4">
            <div className="text-center bg-[#1c1236] border border-white/10 rounded px-4 py-1">
              <div className="text-[9px] text-white/50 uppercase tracking-wider">Выигрыш</div>
              <div className="text-sm font-bold text-white">{formatStars(totalWin)} ★</div>
            </div>
            <div className="text-center bg-[#1c1236] border border-white/10 rounded px-4 py-1">
              <div className="text-[9px] text-white/50 uppercase tracking-wider">Фриспины</div>
              <div className="text-sm font-bold text-white">{freeSpins}</div>
            </div>
          </div>
          
          <div className="w-10" />
        </div>
      </main>

      <footer className="relative z-10 bg-[#140b2a] border-t border-white/10 px-3 py-3">
        <div className="max-w-md mx-auto">
          <div className="flex items-center justify-between gap-2 mb-2">
            <button
              onClick={() => betIndex > 0 && setBetIndex(betIndex - 1)}
              disabled={isSpinning || betIndex === 0}
              className="w-9 h-9 rounded flex items-center justify-center bg-[#1c1236] border border-white/10 disabled:opacity-40"
              data-testid="button-decrease-bet"
            >
              <Minus className="w-4 h-4 text-white" />
            </button>
            
            <button
              onClick={() => {
                setSuperTurbo(!superTurbo);
                if (!superTurbo) setTurboMode(false);
              }}
              className={`w-8 h-8 rounded flex items-center justify-center transition-all ${superTurbo ? 'bg-amber-600' : 'bg-[#1c1236] border border-white/10'}`}
              data-testid="button-super-turbo"
            >
              <Zap className={`w-4 h-4 ${superTurbo ? 'text-white' : 'text-white/60'}`} />
              <Zap className={`w-3 h-3 -ml-2 ${superTurbo ? 'text-white' : 'text-white/60'}`} />
            </button>

            <button
              onClick={() => spin(currentBet)}
              disabled={isSpinning || balance < currentBet}
              className="flex-1 max-w-[140px] h-12 rounded-lg flex items-center justify-center transition-all active:scale-95 disabled:opacity-50"
              style={{
                background: isSpinning 
                  ? 'linear-gradient(180deg, #333 0%, #222 100%)'
                  : 'linear-gradient(180deg, #ffe7a6 0%, #fbbf45 45%, #ef9a26 100%)',
                border: 'none',
                boxShadow: isSpinning ? 'none' : '0 4px 20px rgba(212,175,55,0.4)'
              }}
              data-testid="button-spin"
            >
              {isSpinning ? (
                <motion.div 
                  className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full"
                  animate={{ rotate: 360 }}
                  transition={{ duration: 0.5, repeat: Infinity, ease: "linear" }}
                />
              ) : (
                <span className="font-display text-sm font-bold text-[#3a1c02]">КРУТИТЬ</span>
              )}
            </button>

            <button
              onClick={() => {
                setAutoPlay(!autoPlay);
                if (!autoPlay && !isSpinning) spin(currentBet);
              }}
              className={`w-8 h-8 rounded flex items-center justify-center transition-all ${autoPlay ? 'bg-green-600' : 'bg-[#1c1236] border border-white/10'}`}
              data-testid="button-autoplay"
            >
              <RotateCcw className={`w-4 h-4 ${autoPlay ? 'text-white' : 'text-white/60'}`} />
            </button>

            <button
              onClick={() => betIndex < BET_AMOUNTS.length - 1 && setBetIndex(betIndex + 1)}
              disabled={isSpinning || betIndex === BET_AMOUNTS.length - 1}
              className="w-9 h-9 rounded flex items-center justify-center bg-[#1c1236] border border-white/10 disabled:opacity-40"
              data-testid="button-increase-bet"
            >
              <Plus className="w-4 h-4 text-white" />
            </button>
          </div>
          
          <div className="flex items-center justify-between gap-2">
            <div 
              className="flex-1 text-center py-2 px-3 rounded"
              style={{ background: 'rgba(28,18,54,0.85)', border: '1px solid rgba(255,255,255,.1)' }}
            >
              <div className="text-[9px] text-white/50 uppercase tracking-wider">Баланс</div>
              <div className="text-sm font-bold text-white">{formatStars(balance)} ★</div>
            </div>
            <div 
              className="flex-1 text-center py-2 px-3 rounded"
              style={{ background: 'rgba(212,175,55,0.15)', border: '1px solid #B8860B' }}
            >
              <div className="text-[9px] text-amber-400/70 uppercase tracking-wider">Ставка</div>
              <div className="text-sm font-bold text-amber-400">{formatStars(currentBet)} ★</div>
            </div>
            {winAmount > 0 ? (
              <div 
                className="flex-1 text-center py-2 px-3 rounded"
                style={{ background: 'rgba(34,197,94,0.15)', border: '1px solid #22c55e' }}
              >
                <div className="text-[9px] text-green-400/70 uppercase tracking-wider">Выигрыш</div>
                <motion.div 
                  className="text-green-400 font-bold text-sm"
                  animate={{ scale: [1, 1.1, 1] }}
                  transition={{ duration: 0.5, repeat: 3 }}
                >
                  {formatStars(winAmount)} ★
                </motion.div>
                {winningSymbolName && (
                  <div className="text-green-400/70 text-[8px] mt-0.5 truncate">
                    {winningSymbolName}
                  </div>
                )}
              </div>
            ) : (
              <div 
                className="flex-1 text-center py-2 px-3 rounded"
                style={{ background: 'rgba(28,18,54,0.85)', border: '1px solid rgba(255,255,255,.1)' }}
              >
                <div className="text-[9px] text-white/50 uppercase tracking-wider">Выигрыш</div>
                <div className="text-sm font-bold text-white/30">0 ★</div>
              </div>
            )}
          </div>
        </div>
      </footer>

      <AnimatePresence>
        {showMenu && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/70"
            onClick={() => setShowMenu(false)}
          >
            <motion.div
              initial={{ y: 300 }}
              animate={{ y: 0 }}
              exit={{ y: 300 }}
              className="w-full max-w-md bg-[#1c1236] rounded-t-2xl p-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="grid grid-cols-2 gap-3">
                <button 
                  onClick={() => { setShowMenu(false); setShowBonusBuy(true); }}
                  className="col-span-2 flex items-center justify-center gap-3 p-4 rounded-lg"
                  style={{
                    background: 'linear-gradient(180deg, #B8860B 0%, #D4AF37 50%, #B8860B 100%)',
                    border: '2px solid #FFD700',
                    boxShadow: '0 0 20px rgba(212,175,55,0.4)',
                  }}
                  data-testid="button-buy-bonus"
                >
                  <Zap className="w-6 h-6 text-black" />
                  <span className="text-black font-bold text-lg">КУПИТЬ БОНУС</span>
                </button>
                <button 
                  onClick={() => { setShowMenu(false); setShowInfo(true); }}
                  className="flex items-center gap-3 p-4 bg-[#2a1c4c] rounded-lg hover:bg-[#33235a]"
                >
                  <Info className="w-5 h-5 text-white/70" />
                  <span className="text-white text-sm">ПРАВИЛА</span>
                </button>
                <button 
                  onClick={() => { setShowMenu(false); onBack(); }}
                  className="flex items-center gap-3 p-4 bg-[#2a1c4c] rounded-lg hover:bg-[#33235a]"
                >
                  <Home className="w-5 h-5 text-white/70" />
                  <span className="text-white text-sm">В ЛОББИ</span>
                </button>
                <button 
                  onClick={() => { setSuperTurbo(!superTurbo); setShowMenu(false); }}
                  className={`flex items-center gap-3 p-4 rounded-lg ${superTurbo ? 'bg-amber-600/30 border border-amber-600' : 'bg-[#2a1c4c]'}`}
                >
                  <div className="flex">
                    <Zap className="w-5 h-5 text-white/70" />
                    <Zap className="w-4 h-4 -ml-2 text-white/70" />
                  </div>
                  <span className="text-white text-sm">СУПЕРТУРБО</span>
                </button>
                <button 
                  onClick={() => { setTurboMode(!turboMode); setShowMenu(false); }}
                  className={`flex items-center gap-3 p-4 rounded-lg ${turboMode ? 'bg-amber-600/30 border border-amber-600' : 'bg-[#2a1c4c]'}`}
                >
                  <Zap className="w-5 h-5 text-white/70" />
                  <span className="text-white text-sm">ТУРБО</span>
                </button>
                <button className="flex items-center gap-3 p-4 bg-[#2a1c4c] rounded-lg hover:bg-[#33235a]">
                  <Volume2 className="w-5 h-5 text-white/70" />
                  <span className="text-white text-sm">ЗВУК</span>
                </button>
                <button className="flex items-center gap-3 p-4 bg-[#2a1c4c] rounded-lg hover:bg-[#33235a]">
                  <Music className="w-5 h-5 text-white/70" />
                  <span className="text-white text-sm">МУЗЫКА</span>
                </button>
              </div>
              <button 
                onClick={() => setShowMenu(false)}
                className="w-10 h-10 mt-4 mx-auto flex items-center justify-center rounded-full bg-[#33235a] hover:bg-[#3d2a6b]"
              >
                <X className="w-5 h-5 text-white" />
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showBigWin && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
            onClick={() => setShowBigWin(false)}
          >
            <motion.div
              initial={{ scale: 0, rotate: -180 }}
              animate={{ scale: 1, rotate: 0 }}
              exit={{ scale: 0 }}
              transition={{ type: "spring", damping: 12 }}
              className="text-center"
            >
              <motion.div
                animate={{ 
                  textShadow: ['0 0 20px rgba(212,175,55,0.5)', '0 0 60px rgba(212,175,55,1)', '0 0 20px rgba(212,175,55,0.5)']
                }}
                transition={{ duration: 0.5, repeat: Infinity }}
                className="text-5xl font-black mb-4"
                style={{
                  background: 'linear-gradient(180deg, #FFD700 0%, #D4AF37 50%, #B8860B 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }}
              >
                {bigWinType}
              </motion.div>
              <motion.div
                animate={{ scale: [1, 1.15, 1] }}
                transition={{ duration: 0.4, repeat: Infinity }}
                className="text-4xl font-bold text-white"
                style={{ textShadow: '0 0 30px rgba(212,175,55,0.8)' }}
              >
                {formatStars(winAmount)} ★
              </motion.div>
              <div className="mt-6 text-white/50 text-xs uppercase tracking-wider">Нажмите, чтобы продолжить</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {waitingForResume && bonusState.mode !== "none" && bonusState.spinsRemaining > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center"
            style={{
              background: 'linear-gradient(180deg, rgba(0,0,0,0.95) 0%, rgba(28,18,54,0.98) 100%)',
            }}
          >
            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring" }}
              className="text-center p-8"
            >
              <motion.h2
                animate={{ 
                  textShadow: ['0 0 20px rgba(212,175,55,0.5)', '0 0 40px rgba(212,175,55,1)', '0 0 20px rgba(212,175,55,0.5)']
                }}
                transition={{ duration: 1.5, repeat: Infinity }}
                className="text-3xl font-black mb-4"
                style={{
                  background: 'linear-gradient(180deg, #FFD700 0%, #D4AF37 50%, #B8860B 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }}
              >
                БОНУС НА ПАУЗЕ
              </motion.h2>
              
              <p className="text-white/80 text-lg mb-2">
                {bonusState.mode === "velvet_nights" ? "Бархатная ночь" : bonusState.mode === "golden_hits" ? "Золотые хиты" : "Чёрное золото"}
              </p>
              
              <p className="text-amber-400 text-2xl font-bold mb-6">
                {bonusState.spinsRemaining} ФРИСПИНОВ ОСТАЛОСЬ
              </p>
              
              {bonusState.totalWin > 0 && (
                <p className="text-white/70 mb-6">
                  Текущий выигрыш: {formatStars(bonusState.totalWin)} ★
                </p>
              )}
              
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  waitingForResumeRef.current = false;
                  setWaitingForResume(false);
                  localStorage.removeItem("luxe_bonus_state");
                  setTimeout(() => {
                    spinMutation.mutate(bonusBetAmount);
                  }, 300);
                }}
                className="px-8 py-4 rounded-lg font-bold text-lg"
                style={{
                  background: 'linear-gradient(180deg, #D4AF37 0%, #B8860B 100%)',
                  color: '#000',
                  boxShadow: '0 0 20px rgba(212,175,55,0.5)',
                }}
                data-testid="button-resume-bonus"
              >
                ПРОДОЛЖИТЬ БОНУС
              </motion.button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showBonusIntro && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden"
            onClick={() => {
              if (bonusCountdown === 0) {
                setShowBonusIntro(false);
                setStartBonusSpin(true);
              }
            }}
            style={{
              background: 'linear-gradient(180deg, #0f0821 0%, #1c1236 100%)',
            }}
          >
            <motion.div
              className="absolute inset-0 pointer-events-none"
              animate={{
                background: [
                  'radial-gradient(ellipse at 30% 20%, rgba(212,175,55,0.4) 0%, transparent 50%)',
                  'radial-gradient(ellipse at 70% 80%, rgba(212,175,55,0.4) 0%, transparent 50%)',
                  'radial-gradient(ellipse at 30% 20%, rgba(212,175,55,0.4) 0%, transparent 50%)',
                ]
              }}
              transition={{ duration: 4, repeat: Infinity }}
            />
            
            <motion.div
              initial={{ y: -50, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ delay: 0.2, type: "spring" }}
              className="text-center mb-8"
            >
              <motion.h1
                animate={{ 
                  textShadow: ['0 0 20px rgba(212,175,55,0.5)', '0 0 60px rgba(212,175,55,1)', '0 0 20px rgba(212,175,55,0.5)']
                }}
                transition={{ duration: 1.5, repeat: Infinity }}
                className="text-4xl font-black tracking-wider"
                style={{
                  background: 'linear-gradient(180deg, #FFD700 0%, #D4AF37 40%, #8B6914 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  textShadow: '0 4px 15px rgba(212,175,55,0.5)',
                }}
              >
                {bonusState.mode === "velvet_nights" 
                  ? "БАРХАТНАЯ НОЧЬ" 
                  : bonusState.mode === "golden_hits" 
                    ? "ЗОЛОТЫЕ ХИТЫ" 
                    : "ЧЁРНОЕ ЗОЛОТО"}
              </motion.h1>
            </motion.div>

            <motion.div
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: 0.4, type: "spring" }}
              className="relative mx-6 max-w-sm"
              style={{
                background: 'rgba(0,0,0,0.9)',
                border: '3px solid #B8860B',
                boxShadow: '0 0 30px rgba(212,175,55,0.3), inset 0 0 20px rgba(0,0,0,0.5)',
              }}
            >
              <div className="p-6 text-center">
                <motion.div
                  animate={{ scale: [1, 1.05, 1] }}
                  transition={{ duration: 1, repeat: Infinity }}
                  className="text-2xl font-bold text-amber-400 mb-4"
                >
                  ВЫ ВЫИГРАЛИ {freeSpins} ФРИСПИНОВ
                </motion.div>
                
                <div className="text-white/80 text-sm leading-relaxed mb-4">
                  {bonusState.mode === "velvet_nights" 
                    ? "Все клетки сразу в золотых рамках! Множители удваиваются при выигрыше, а рамки джекпотов обновляются после выплаты."
                    : bonusState.mode === "golden_hits"
                      ? "С самого начала на поле 3 золотые рамки. Все рамки липкие, множители удваиваются при выигрыше."
                      : "На поле появится 1 золотая рамка. Рамки липкие и удваивают множители при выигрыше."}
                </div>
                
                <div className="text-amber-400/70 text-xs">
                  Новые символы FS во время бонуса дают дополнительные фриспины.
                </div>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.5 }}
              className="mt-12 text-center"
            >
              {bonusCountdown > 0 ? (
                <div className="flex flex-col items-center gap-2">
                  <motion.div
                    key={bonusCountdown}
                    initial={{ scale: 1.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="text-5xl font-bold text-amber-400"
                    style={{ textShadow: '0 0 20px rgba(212,175,55,0.8)' }}
                  >
                    {bonusCountdown}
                  </motion.div>
                  <div className="text-white/50 text-xs uppercase tracking-widest">
                    ПРИГОТОВЬТЕСЬ…
                  </div>
                </div>
              ) : (
                <motion.div
                  animate={{ scale: [1, 1.05, 1] }}
                  transition={{ duration: 0.5, repeat: Infinity }}
                  className="text-white text-lg font-bold uppercase tracking-widest cursor-pointer"
                  style={{ textShadow: '0 0 10px rgba(255,255,255,0.5)' }}
                >
                  НАЖМИТЕ, ЧТОБЫ НАЧАТЬ
                </motion.div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {bonusState.mode !== "none" && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-40 flex flex-col items-center gap-2">
          <div 
            className="px-4 py-2 rounded-full text-center"
            style={{
              background: bonusState.mode === "velvet_nights" 
                ? 'linear-gradient(180deg, #8B0000 0%, #DC143C 100%)' 
                : bonusState.mode === "golden_hits"
                  ? 'linear-gradient(180deg, #B8860B 0%, #FFD700 100%)'
                  : 'linear-gradient(180deg, #1c1236 0%, #333 100%)',
              border: '2px solid #FFD700',
              boxShadow: '0 0 20px rgba(212,175,55,0.5)',
            }}
          >
            <div className="text-amber-400 text-xs font-bold uppercase tracking-wider">
              {bonusState.mode === "velvet_nights" 
                ? "БАРХАТНАЯ НОЧЬ" 
                : bonusState.mode === "golden_hits" 
                  ? "ЗОЛОТЫЕ ХИТЫ" 
                  : "ЧЁРНОЕ ЗОЛОТО"}
            </div>
            <div className="text-white font-bold text-lg">
              {freeSpins} ФРИСПИНОВ
            </div>
          </div>
          <div className="text-amber-400/80 text-xs">
            Выигрыш: {formatStars(bonusState.totalWin)} ★
          </div>
        </div>
      )}

      <AnimatePresence>
        {showInfo && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            onClick={() => setShowInfo(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-md max-h-[80vh] overflow-y-auto rounded-xl p-5"
              style={{
                background: 'linear-gradient(180deg, #1c1236 0%, #140b2a 100%)',
                border: '2px solid #D4AF37',
                boxShadow: '0 0 30px rgba(212,175,55,0.3)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-amber-400">Люкс Слоты — правила</h2>
                <button 
                  onClick={() => setShowInfo(false)}
                  className="text-white/50 hover:text-white"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="space-y-4 text-white/80 text-sm">
                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Как играть</h3>
                  <p>Слот 5×4 с 20 линиями. Соберите 3 и более одинаковых символа на линии слева направо. Каждый спин списывает ставку, выигрыш зачисляется автоматически.</p>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Золотые рамки</h3>
                  <p>Случайные клетки получают золотые рамки с множителями ×2–×10. Если выигрышный символ попал в рамку, множитель применяется к выигрышу.</p>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Символ WILD</h3>
                  <p>WILD заменяет любой символ, кроме FS, и помогает собрать выигрышную линию.</p>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Бонус фриспинов</h3>
                  <p>3 и более символа FS в любом месте запускают фриспины:</p>
                  <ul className="list-disc list-inside mt-1 space-y-1 text-white/70">
                    <li><span className="text-white">3 FS:</span> «Чёрное золото» — 10 фриспинов + 1 липкая рамка</li>
                    <li><span className="text-white">4 FS:</span> «Золотые хиты» — 12 фриспинов + 3 липкие рамки</li>
                    <li><span className="text-white">5+ FS:</span> «Бархатная ночь» — 14 фриспинов, рамки на всём поле</li>
                  </ul>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Покупка бонуса</h3>
                  <p>Бонус можно купить сразу:</p>
                  <ul className="list-disc list-inside mt-1 space-y-1 text-white/70">
                    <li><span className="text-white">БОНУС (×100 ставки):</span> «Чёрное золото» или «Золотые хиты»</li>
                    <li><span className="text-white">СУПЕРБОНУС (×300 ставки):</span> «Бархатная ночь» — 14 спинов и все рамки</li>
                  </ul>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Повторный запуск</h3>
                  <p>Во время фриспинов 2 символа FS дают +2 спина, 3 и более — +4 спина.</p>
                </div>

                <div>
                  <h3 className="text-amber-400 font-bold mb-1">Джекпоты</h3>
                  <p>Некоторые рамки содержат джекпоты (MINI, MAJOR, MEGA) — мгновенный приз от размера ставки.</p>
                </div>

                <div className="border-t border-white/10 pt-3">
                  <p className="text-white/50 text-xs">RTP 96,5% · ставка от 5 до 5 000 ★</p>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bonus Buy Modal */}
      <AnimatePresence>
        {showBonusBuy && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            onClick={() => setShowBonusBuy(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-sm rounded-xl p-5"
              style={{
                background: 'linear-gradient(180deg, #1c1236 0%, #140b2a 100%)',
                border: '2px solid #D4AF37',
                boxShadow: '0 0 30px rgba(212,175,55,0.3)'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-amber-400">КУПИТЬ БОНУС</h2>
                <button 
                  onClick={() => setShowBonusBuy(false)}
                  className="text-white/50 hover:text-white"
                  data-testid="button-close-bonus-buy"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="text-center mb-4">
                <div className="text-white/70 text-sm mb-2">Select Bet</div>
                <div className="flex items-center justify-center gap-4">
                  <button
                    onClick={() => betIndex > 0 && setBetIndex(betIndex - 1)}
                    disabled={betIndex === 0}
                    className="w-10 h-10 rounded-full flex items-center justify-center bg-[#33235a] border border-[#555] disabled:opacity-40 hover:bg-[#3d2a6b]"
                    data-testid="bonus-buy-decrease-bet"
                  >
                    <Minus className="w-5 h-5 text-white" />
                  </button>
                  <div className="text-3xl font-bold text-amber-400 min-w-[100px]">{formatStars(currentBet)} ★</div>
                  <button
                    onClick={() => betIndex < BET_AMOUNTS.length - 1 && setBetIndex(betIndex + 1)}
                    disabled={betIndex === BET_AMOUNTS.length - 1}
                    className="w-10 h-10 rounded-full flex items-center justify-center bg-[#33235a] border border-[#555] disabled:opacity-40 hover:bg-[#3d2a6b]"
                    data-testid="bonus-buy-increase-bet"
                  >
                    <Plus className="w-5 h-5 text-white" />
                  </button>
                </div>
              </div>

              <div className="space-y-3">
                {/* Regular Bonus - 100x */}
                <button
                  onClick={() => buyBonus("regular")}
                  disabled={bonusBuyMutation.isPending || balance < currentBet * 100}
                  className="w-full p-4 rounded-lg transition-all disabled:opacity-50"
                  style={{
                    background: 'linear-gradient(180deg, #333 0%, #1c1236 100%)',
                    border: '2px solid #B8860B',
                  }}
                  data-testid="button-buy-regular-bonus"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-left">
                      <div className="text-amber-400 font-bold">BONUS</div>
                      <div className="text-white/60 text-xs">Black & Gold or Golden Hits</div>
                      <div className="text-white/60 text-xs">10-12 Free Spins</div>
                    </div>
                    <div className="text-right">
                      <div className="text-white font-bold text-lg">{formatStars((currentBet * 100))} ★</div>
                      <div className="text-amber-400/70 text-xs">100x BET</div>
                    </div>
                  </div>
                </button>

                {/* Super Bonus - 300x */}
                <button
                  onClick={() => buyBonus("super")}
                  disabled={bonusBuyMutation.isPending || balance < currentBet * 300}
                  className="w-full p-4 rounded-lg transition-all disabled:opacity-50"
                  style={{
                    background: 'linear-gradient(180deg, #8B0000 0%, #DC143C 50%, #8B0000 100%)',
                    border: '2px solid #FFD700',
                    boxShadow: '0 0 20px rgba(220,20,60,0.3)',
                  }}
                  data-testid="button-buy-super-bonus"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-left">
                      <div className="text-amber-400 font-bold text-lg">SUPER BONUS</div>
                      <div className="text-white/80 text-xs">VELVET NIGHTS</div>
                      <div className="text-white/80 text-xs">14 Free Spins + All Frames!</div>
                    </div>
                    <div className="text-right">
                      <div className="text-white font-bold text-xl">{formatStars((currentBet * 300))} ★</div>
                      <div className="text-amber-400 text-xs font-bold">300x BET</div>
                    </div>
                  </div>
                </button>
              </div>

              <div className="mt-4 text-center text-white/50 text-xs">
                Ваш баланс: {formatStars(balance)} ★
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
