import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect, useRef, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { GameHeader } from "@/components/GameHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useTelegram } from "@/components/TelegramProvider";
// Games always use USD - Stars are only for conversion
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { useLanguage } from "@/components/LanguageProvider";

interface CrashGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type GamePhase = "betting" | "preparing" | "running" | "crashed";

const BETTING_TIME = 5000;
const PREPARING_TIME = 3000;
const CRASH_DISPLAY_TIME = 2000;
const STATUS_POLL_MS = 300;

// Same curve the server uses: multiplier(t) = e^(0.1 * t_seconds)
function multiplierAt(elapsedMs: number) {
  return Math.floor(Math.exp(0.1 * Math.max(0, elapsedMs) / 1000) * 100) / 100;
}

export function CrashGame({ balance, onBalanceChange, onBack }: CrashGameProps) {
  const gameConfig = starsGameConfig("crash");
  const { hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();

  const [phase, setPhase] = useState<GamePhase>("betting");
  const [multiplier, setMultiplier] = useState(1.0);
  const [phaseTimeLeft, setPhaseTimeLeft] = useState(BETTING_TIME);

  const [betAmount, setBetAmount] = useState(50);
  const [lastBetAmount, setLastBetAmount] = useState(50);
  const [hasBet, setHasBet] = useState(false);
  const [hasCashedOut, setHasCashedOut] = useState(false);
  const [cashOutMultiplier, setCashOutMultiplier] = useState(0);
  const [cashOutPayout, setCashOutPayout] = useState(0);

  const [autoBet, setAutoBet] = useState(false);
  const [autoCashout, setAutoCashout] = useState(false);
  const [autoCashoutAt, setAutoCashoutAt] = useState(2.0);

  // C-04: only real results of this player's rounds (no invented history)
  const [history, setHistory] = useState<number[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const starsRef = useRef<{ x: number; y: number; size: number; speed: number }[]>([]);
  /** Known crash point: only for rounds without a bet (visual) or after the server revealed it. */
  const crashPointRef = useRef<number>(0);
  const gameIdRef = useRef<string | null>(null);
  const hasBetRef = useRef(false);
  const hasCashedOutRef = useRef(false);
  const cashingOutRef = useRef(false);
  const lastBetAmountRef = useRef(1);
  const phaseRef = useRef<GamePhase>("betting");
  const balanceRef = useRef(balance);
  const autoBetRef = useRef(autoBet);
  const autoCashoutRef = useRef(autoCashout);
  const autoCashoutAtRef = useRef(autoCashoutAt);

  const phaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { hasBetRef.current = hasBet; }, [hasBet]);
  useEffect(() => { hasCashedOutRef.current = hasCashedOut; }, [hasCashedOut]);
  useEffect(() => { lastBetAmountRef.current = lastBetAmount; }, [lastBetAmount]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { balanceRef.current = balance; }, [balance]);
  useEffect(() => { autoBetRef.current = autoBet; }, [autoBet]);
  useEffect(() => { autoCashoutRef.current = autoCashout; }, [autoCashout]);
  useEffect(() => { autoCashoutAtRef.current = autoCashoutAt; }, [autoCashoutAt]);

  useEffect(() => {
    setCurrentGame("crash");
  }, [setCurrentGame]);

  useEffect(() => {
    starsRef.current = Array.from({ length: 100 }, () => ({
      x: Math.random(),
      y: Math.random(),
      size: Math.random() * 2 + 0.5,
      speed: Math.random() * 2 + 1,
    }));
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    if (phaseTimerRef.current) clearTimeout(phaseTimerRef.current);
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    phaseTimerRef.current = null;
    countdownIntervalRef.current = null;
    animationRef.current = null;
    stopPolling();
  }, [stopPolling]);

  const refreshUser = useCallback((newBalance?: number) => {
    if (newBalance !== undefined) onBalanceChange(newBalance);
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
  }, [onBalanceChange, queryClient]);

  // Function refs break the circular dependencies between the phase functions
  const startBettingPhaseRef = useRef<() => void>(() => {});
  const handleCrashRef = useRef<(point: number) => void>(() => {});

  const handleCrash = useCallback((finalCrashPoint: number) => {
    if (phaseRef.current === "crashed") return;
    clearAllTimers();
    phaseRef.current = "crashed";
    setPhase("crashed");
    setMultiplier(finalCrashPoint);
    hapticFeedback("heavy");

    if (gameIdRef.current) {
      setHistory((prev) => [finalCrashPoint, ...prev.slice(0, 7)]);
      refreshUser();
    }
    gameIdRef.current = null;

    phaseTimerRef.current = setTimeout(() => {
      startBettingPhaseRef.current();
      if (autoBetRef.current && lastBetAmountRef.current <= balanceRef.current) {
        setHasBet(true);
        hasBetRef.current = true;
      }
    }, CRASH_DISPLAY_TIME);
  }, [clearAllTimers, hapticFeedback, refreshUser]);
  handleCrashRef.current = handleCrash;

  const pollStatus = useCallback(async () => {
    const gameId = gameIdRef.current;
    if (!gameId || hasCashedOutRef.current) return;
    try {
      const res = await fetch(`/api/games/crash/${gameId}/status`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.crashed && typeof data.crashPoint === "number") {
        handleCrashRef.current(data.crashPoint);
      }
    } catch {
      /* network hiccup: the next poll retries */
    }
  }, []);

  const startRunningPhase = useCallback(async () => {
    clearAllTimers();
    crashPointRef.current = 0;
    gameIdRef.current = null;

    if (hasBetRef.current) {
      try {
        // G-01: the round (and its crash point) is created and kept on the server
        const res = await apiRequest("POST", "/api/games/crash/start", {
          amount: lastBetAmountRef.current,
          currency: "stars",
        });
        const data = await res.json();
        gameIdRef.current = data.gameId;
        refreshUser(data.newBalance);
      } catch (error: any) {
        toast({ title: t("error"), description: error?.message || t("failedToBet"), variant: "destructive" });
        setHasBet(false);
        hasBetRef.current = false;
      }
    }

    if (!gameIdRef.current) {
      // No money involved: a purely visual round
      crashPointRef.current = 1 + Math.random() * 4;
    } else {
      pollRef.current = setInterval(pollStatus, STATUS_POLL_MS);
    }

    startTimeRef.current = Date.now();
    phaseRef.current = "running";
    setPhase("running");
  }, [clearAllTimers, pollStatus, refreshUser, toast, t]);

  const startPreparingPhase = useCallback(() => {
    clearAllTimers();
    setPhase("preparing");
    setPhaseTimeLeft(PREPARING_TIME);
    let timeLeft = PREPARING_TIME;
    countdownIntervalRef.current = setInterval(() => {
      timeLeft -= 100;
      setPhaseTimeLeft(Math.max(0, timeLeft));
    }, 100);
    phaseTimerRef.current = setTimeout(() => { void startRunningPhase(); }, PREPARING_TIME);
  }, [clearAllTimers, startRunningPhase]);

  const startBettingPhase = useCallback(() => {
    clearAllTimers();
    setPhase("betting");
    setMultiplier(1.0);
    setHasCashedOut(false);
    hasCashedOutRef.current = false;
    cashingOutRef.current = false;
    setCashOutMultiplier(0);
    setCashOutPayout(0);
    setHasBet(false);
    hasBetRef.current = false;
    setPhaseTimeLeft(BETTING_TIME);
    crashPointRef.current = 0;
    gameIdRef.current = null;

    let timeLeft = BETTING_TIME;
    countdownIntervalRef.current = setInterval(() => {
      timeLeft -= 100;
      setPhaseTimeLeft(Math.max(0, timeLeft));
    }, 100);
    phaseTimerRef.current = setTimeout(startPreparingPhase, BETTING_TIME);
  }, [clearAllTimers, startPreparingPhase]);
  startBettingPhaseRef.current = startBettingPhase;

  // The bet is reserved for the next launch; the server debits it when the round starts.
  const placeBet = useCallback((amount: number) => {
    if (phaseRef.current !== "betting") return;
    if (amount > balance) {
      toast({ title: t("insufficientFunds"), variant: "destructive" });
      return;
    }
    if (amount < gameConfig.minBet || amount > gameConfig.maxBet) return;
    setLastBetAmount(amount);
    lastBetAmountRef.current = amount;
    setHasBet(true);
    hasBetRef.current = true;
    hapticFeedback("medium");
  }, [balance, gameConfig.minBet, gameConfig.maxBet, hapticFeedback, toast, t]);

  const cashOut = useCallback(async () => {
    const gameId = gameIdRef.current;
    if (phaseRef.current !== "running" || !gameId || hasCashedOutRef.current || cashingOutRef.current) return;
    cashingOutRef.current = true;
    hapticFeedback("heavy");
    try {
      // The server decides the multiplier from its own clock.
      const res = await apiRequest("POST", "/api/games/crash/cashout", { gameId });
      const data = await res.json();
      if (data.success) {
        setHasCashedOut(true);
        hasCashedOutRef.current = true;
        stopPolling();
        setCashOutMultiplier(data.multiplier);
        setCashOutPayout(data.payout);
        crashPointRef.current = data.crashPoint;
        setHistory((prev) => [data.crashPoint, ...prev.slice(0, 7)]);
        gameIdRef.current = null;
        refreshUser(data.newBalance);
        toast({
          title: t("cashedOut"),
          description: `+${formatStars(Number(data.payout))} ★ (${Number(data.multiplier).toFixed(2)}x)`,
        });
      } else if (data.crashed) {
        handleCrashRef.current(data.crashPoint);
      }
    } catch (error: any) {
      toast({ title: t("error"), description: error?.message, variant: "destructive" });
    } finally {
      cashingOutRef.current = false;
    }
  }, [hapticFeedback, refreshUser, stopPolling, toast, t]);
  const cashOutRef = useRef(cashOut);
  cashOutRef.current = cashOut;

  // Animation loop: reads everything through refs, so it is not restarted on every render
  useEffect(() => {
    if (phase !== "running") return;
    const runGame = () => {
      const current = multiplierAt(Date.now() - startTimeRef.current);
      setMultiplier(current);

      if (
        autoCashoutRef.current && gameIdRef.current && !hasCashedOutRef.current &&
        current >= autoCashoutAtRef.current
      ) {
        void cashOutRef.current();
      }

      if (crashPointRef.current > 0 && current >= crashPointRef.current) {
        handleCrashRef.current(crashPointRef.current);
        return;
      }
      animationRef.current = requestAnimationFrame(runGame);
    };
    animationRef.current = requestAnimationFrame(runGame);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    };
  }, [phase]);

  useEffect(() => {
    startBettingPhaseRef.current();
    return () => clearAllTimers();
  }, [clearAllTimers]);

  // Canvas drawing
  const getBackgroundGradient = useCallback((mult: number, crashed: boolean) => {
    if (crashed) return ["#1a0000", "#330000", "#4d0000"];
    if (mult < 1.5) return ["#0a0a1a", "#0f0f2e", "#141452"];
    if (mult < 2) return ["#0f0f2e", "#1a1a5c", "#252580"];
    if (mult < 3) return ["#1a1a5c", "#252580", "#3535a8"];
    if (mult < 5) return ["#252580", "#3535a8", "#4545d0"];
    if (mult < 10) return ["#3535a8", "#4545d0", "#6060ff"];
    return ["#4545d0", "#6060ff", "#8080ff"];
  }, []);

  const drawGame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * 2;
    canvas.height = rect.height * 2;
    ctx.scale(2, 2);

    const width = rect.width;
    const height = rect.height;
    const isCrashed = phase === "crashed";
    const colors = getBackgroundGradient(multiplier, isCrashed);
    const gradient = ctx.createLinearGradient(0, height, 0, 0);
    gradient.addColorStop(0, colors[0]);
    gradient.addColorStop(0.5, colors[1]);
    gradient.addColorStop(1, colors[2]);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // Stars
    const starSpeed = phase === "running" ? multiplier * 0.5 : 0.1;
    ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
    starsRef.current.forEach(star => {
      if (phase === "running") {
        star.y += star.speed * starSpeed * 0.01;
        if (star.y > 1) star.y = 0;
      }
      ctx.beginPath();
      ctx.arc(star.x * width, star.y * height, star.size, 0, Math.PI * 2);
      ctx.fill();
    });

    // Rocket and trail
    if (phase === "running" || phase === "crashed") {
      const rocketX = width / 2;
      const baseY = height * 0.7;
      const rocketY = Math.max(height * 0.2, baseY - (multiplier - 1) * 30);
      
      ctx.save();
      ctx.translate(rocketX, rocketY);
      
      if (isCrashed) ctx.rotate(Math.PI / 4);

      ctx.fillStyle = isCrashed ? "#ff4444" : "#ffffff";
      ctx.beginPath();
      ctx.moveTo(0, -30);
      ctx.lineTo(-12, 15);
      ctx.lineTo(-8, 15);
      ctx.lineTo(-8, 25);
      ctx.lineTo(8, 25);
      ctx.lineTo(8, 15);
      ctx.lineTo(12, 15);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#10b981";
      ctx.beginPath();
      ctx.arc(0, 0, 6, 0, Math.PI * 2);
      ctx.fill();

      if (!isCrashed) {
        const flameHeight = 15 + Math.sin(Date.now() / 50) * 5 + multiplier * 2;
        const flameGradient = ctx.createLinearGradient(0, 25, 0, 25 + flameHeight);
        flameGradient.addColorStop(0, "#ff6b00");
        flameGradient.addColorStop(0.5, "#ff9500");
        flameGradient.addColorStop(1, "rgba(255, 150, 0, 0)");
        ctx.fillStyle = flameGradient;
        ctx.beginPath();
        ctx.moveTo(-6, 25);
        ctx.quadraticCurveTo(-3, 25 + flameHeight * 0.7, 0, 25 + flameHeight);
        ctx.quadraticCurveTo(3, 25 + flameHeight * 0.7, 6, 25);
        ctx.closePath();
        ctx.fill();
      } else {
        for (let i = 0; i < 8; i++) {
          const angle = (i / 8) * Math.PI * 2 + Date.now() / 200;
          const dist = 20 + Math.sin(Date.now() / 100 + i) * 10;
          ctx.fillStyle = `rgba(255, ${50 + i * 20}, 0, 0.8)`;
          ctx.beginPath();
          ctx.arc(Math.cos(angle) * dist, Math.sin(angle) * dist, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      
      ctx.restore();

      // Trail line
      const points: [number, number][] = [];
      const elapsed = (Date.now() - startTimeRef.current) / 1000;
      const maxTime = Math.min(elapsed, 10);
      
      for (let t = 0; t <= maxTime; t += 0.05) {
        const m = Math.pow(Math.E, t * 0.1);
        const x = 20 + (t / 10) * (width - 40);
        const y = height - 30 - ((m - 1) / 5) * (height - 60);
        points.push([x, Math.max(30, y)]);
      }

      if (points.length > 1) {
        ctx.strokeStyle = isCrashed ? "#ef4444" : "#10b981";
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.shadowColor = isCrashed ? "#ef4444" : "#10b981";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        points.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.shadowBlur = 0;

        const lastPoint = points[points.length - 1];
        ctx.fillStyle = isCrashed ? "#ef4444" : "#10b981";
        ctx.beginPath();
        ctx.arc(lastPoint[0], lastPoint[1], 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [phase, multiplier, getBackgroundGradient]);

  useEffect(() => {
    drawGame();
    const interval = setInterval(drawGame, 50);
    return () => clearInterval(interval);
  }, [drawGame]);

  const quickBetAmounts = [0.5, 1, 2, 5, 10];

  return (
    <div 
      className="h-screen flex flex-col overflow-hidden bg-zinc-950"
      data-testid="page-crash-game"
    >
      <GameHeader title={t("crashTitle")} balance={balance} onBack={onBack} gameType="crash" schemaGameType="crash" />

      <main className="flex-1 flex flex-col p-2 gap-2 overflow-hidden">
        {/* History */}
        <div className="flex gap-1.5 overflow-x-auto hide-scrollbar py-1 flex-shrink-0">
          {history.map((h, i) => (
            <span
              key={i}
              className={`px-2 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${
                h >= 2 ? "bg-emerald-500/30 text-emerald-400 border border-emerald-500/50" : "bg-red-500/30 text-red-400 border border-red-500/50"
              }`}
              data-testid={`history-item-${i}`}
            >
              {h.toFixed(2)}x
            </span>
          ))}
        </div>

        {/* Game canvas */}
        <div className="flex-1 relative rounded-2xl overflow-hidden min-h-0 bg-zinc-900">
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full"
            data-testid="crash-canvas"
          />
          
          {/* Overlay */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
            {phase === "betting" && (
              <div className="text-center bg-black/60 backdrop-blur-sm rounded-2xl p-4 border border-yellow-500/50">
                <div className="text-yellow-400 text-lg font-bold mb-1">{t("placeBets")}</div>
                <div className="text-3xl font-bold text-white">{(phaseTimeLeft / 1000).toFixed(1)}с</div>
                {hasBet && (
                  <div className="mt-2 text-emerald-400 text-sm">{t("bet")}: {formatStars(lastBetAmount)} ★</div>
                )}
              </div>
            )}
            
            {phase === "preparing" && (
              <div className="text-center bg-black/60 backdrop-blur-sm rounded-2xl p-4 border border-orange-500/50 animate-pulse">
                <div className="text-orange-400 text-lg font-bold mb-1">{t("launching")}</div>
                <div className="text-4xl font-bold text-white">{Math.ceil(phaseTimeLeft / 1000)}</div>
              </div>
            )}
            
            {(phase === "running" || phase === "crashed") && (
              <div className={`text-center bg-black/60 backdrop-blur-sm rounded-2xl p-4 border ${phase === "crashed" ? "border-red-500/50" : "border-emerald-500/50"}`}>
                <span
                  className={`text-5xl font-bold ${
                    phase === "crashed" ? "text-red-500" : "text-emerald-400"
                  }`}
                  data-testid="multiplier-display"
                >
                  {multiplier.toFixed(2)}x
                </span>
                {phase === "crashed" && (
                  <p className="text-red-500 font-bold mt-2 text-lg">{t("crashed")}</p>
                )}
                {hasCashedOut && (
                  <p className="text-emerald-400 font-medium mt-2 text-sm">
                    {t("cashoutAt")} {cashOutMultiplier.toFixed(2)}x (+{formatStars(cashOutPayout)} ★)
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Controls */}
        <div className="flex-shrink-0 space-y-2">
          {/* Cashout button when running */}
          {phase === "running" && hasBet && !hasCashedOut && (
            <Button
              className="w-full h-12 text-lg font-bold bg-gradient-to-r from-emerald-500 to-green-500 hover:from-emerald-600 hover:to-green-600"
              onClick={cashOut}
              data-testid="button-cash-out"
            >
              {t("cashout")} {formatStars((lastBetAmount * multiplier))} ★
            </Button>
          )}

          {/* Bet controls when betting phase */}
          {phase === "betting" && !hasBet && (
            <div className="space-y-2">
              <div className="flex gap-1">
                {quickBetAmounts.map((amount) => (
                  <Button
                    key={amount}
                    variant="outline"
                    size="sm"
                    className="flex-1 text-xs"
                    onClick={() => setBetAmount(amount)}
                    disabled={amount > balance}
                  >
                    ${amount}
                  </Button>
                ))}
              </div>
              
              <div className="flex gap-2">
                <Input
                  type="number"
                  value={betAmount}
                  onChange={(e) => setBetAmount(parseFloat(e.target.value) || 0)}
                  className="flex-1 h-12 text-center text-lg"
                  min={gameConfig.minBet}
                  max={Math.min(gameConfig.maxBet, balance)}
                  data-testid="input-bet-amount"
                />
                <Button
                  className="h-12 px-8 text-lg font-bold bg-emerald-600 hover:bg-emerald-700"
                  onClick={() => placeBet(betAmount)}
                  disabled={betAmount > balance || betAmount < gameConfig.minBet}
                  data-testid="button-place-bet"
                >
                  {t("bet")}
                </Button>
              </div>
            </div>
          )}

          {/* Waiting message */}
          {phase === "betting" && hasBet && (
            <div className="text-center py-3 text-emerald-400 font-medium">
              {t("betAccepted")}: {formatStars(lastBetAmount)} ★
            </div>
          )}
          
          {phase !== "betting" && !hasBet && phase !== "crashed" && (
            <div className="text-center py-3 text-zinc-500">
              {t("waitingNextRound")}...
            </div>
          )}

          {/* Auto features */}
          <div className="flex gap-4 p-3 bg-zinc-900 rounded-xl border border-zinc-800">
            <div className="flex items-center gap-2 flex-1">
              <Switch
                checked={autoBet}
                onCheckedChange={setAutoBet}
                data-testid="switch-auto-bet"
              />
              <span className="text-sm text-zinc-400">{t("autoBet")}</span>
            </div>
            
            <div className="flex items-center gap-2 flex-1">
              <Switch
                checked={autoCashout}
                onCheckedChange={setAutoCashout}
                data-testid="switch-auto-cashout"
              />
              <span className="text-sm text-zinc-400">{t("autoCashout")}</span>
              {autoCashout && (
                <Input
                  type="number"
                  value={autoCashoutAt}
                  onChange={(e) => setAutoCashoutAt(parseFloat(e.target.value) || 2)}
                  className="w-16 h-7 text-xs text-center"
                  min={1.1}
                  step={0.1}
                  data-testid="input-auto-cashout"
                />
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
