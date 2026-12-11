import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect, useRef, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Minus, Plus } from "lucide-react";
import { GameHeader } from "@/components/GameHeader";
import { Switch } from "@/components/ui/switch";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { sfx, startEngine } from "@/lib/sfx";
import { apiErrorText } from "@/lib/gifts";

interface CrashGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type GamePhase = "betting" | "preparing" | "running" | "crashed";

const BETTING_TIME = 7000;
const PREPARING_TIME = 1500;
const CRASH_DISPLAY_TIME = 2600;
const STATUS_POLL_MS = 300;
const CHIPS = [50, 100, 500, 1000];

// Same curve the server uses: multiplier(t) = e^(0.1 * t_seconds)
function multiplierAt(elapsedMs: number) {
  return Math.floor(Math.exp((0.1 * Math.max(0, elapsedMs)) / 1000) * 100) / 100;
}
const fmtX = (m: number) => m.toFixed(2).replace(".", ",") + "×";

interface Star { x: number; y: number; size: number; tw: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string }

export function CrashGame({ balance, onBalanceChange, onBack }: CrashGameProps) {
  const gameConfig = starsGameConfig("crash");
  const { hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();

  const [phase, setPhase] = useState<GamePhase>("betting");
  const [multiplier, setMultiplier] = useState(1.0);
  const [phaseTimeLeft, setPhaseTimeLeft] = useState(BETTING_TIME);

  const [betAmount, setBetAmount] = useState(100);
  const [lastBetAmount, setLastBetAmount] = useState(100);
  const [hasBet, setHasBet] = useState(false);
  const [queued, setQueued] = useState(false);
  const [hasCashedOut, setHasCashedOut] = useState(false);
  const [cashOutMultiplier, setCashOutMultiplier] = useState(0);
  const [cashOutPayout, setCashOutPayout] = useState(0);
  const [autoCashout, setAutoCashout] = useState(false);
  const [autoCashoutAt, setAutoCashoutAt] = useState(2.0);
  const [parachute, setParachute] = useState<{ x: number; y: number; amount: number; id: number } | null>(null);
  const [history, setHistory] = useState<number[]>([]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const animationRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const starsRef = useRef<Star[]>([]);
  const particlesRef = useRef<Particle[]>([]);
  const rocketPosRef = useRef({ x: 0, y: 0, angle: 0 });
  const crashPointRef = useRef<number>(0);
  const gameIdRef = useRef<string | null>(null);
  const hasBetRef = useRef(false);
  const queuedRef = useRef(false);
  const hasCashedOutRef = useRef(false);
  const cashingOutRef = useRef(false);
  const lastBetAmountRef = useRef(100);
  const phaseRef = useRef<GamePhase>("betting");
  const multRef = useRef(1);
  const crashAtRef = useRef(0);
  const autoCashoutRef = useRef(autoCashout);
  const autoCashoutAtRef = useRef(autoCashoutAt);
  const engineStopRef = useRef<(() => void) | null>(null);

  const phaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => { hasBetRef.current = hasBet; }, [hasBet]);
  useEffect(() => { queuedRef.current = queued; }, [queued]);
  useEffect(() => { hasCashedOutRef.current = hasCashedOut; }, [hasCashedOut]);
  useEffect(() => { phaseRef.current = phase; }, [phase]);
  useEffect(() => { multRef.current = multiplier; }, [multiplier]);
  useEffect(() => { autoCashoutRef.current = autoCashout; }, [autoCashout]);
  useEffect(() => { autoCashoutAtRef.current = autoCashoutAt; }, [autoCashoutAt]);

  useEffect(() => {
    setCurrentGame("crash");
    starsRef.current = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), size: Math.random() * 1.6 + 0.3, tw: Math.random() * Math.PI * 2 }));
    return () => { engineStopRef.current?.(); setCurrentGame("lobby"); };
  }, [setCurrentGame]);

  const stopEngine = () => { engineStopRef.current?.(); engineStopRef.current = null; };

  const stopPolling = useCallback(() => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  }, []);

  const clearAllTimers = useCallback(() => {
    if (phaseTimerRef.current) clearTimeout(phaseTimerRef.current);
    if (countdownIntervalRef.current) clearInterval(countdownIntervalRef.current);
    phaseTimerRef.current = null;
    countdownIntervalRef.current = null;
    stopPolling();
  }, [stopPolling]);

  const refreshUser = useCallback((newBalance?: number) => {
    if (newBalance !== undefined) onBalanceChange(newBalance);
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
  }, [onBalanceChange, queryClient]);

  const startBettingPhaseRef = useRef<() => void>(() => {});
  const handleCrashRef = useRef<(point: number) => void>(() => {});

  const explode = () => {
    const { x, y } = rocketPosRef.current;
    const colors = ["#fff7c2", "#ffd54f", "#ff9800", "#ff5722", "#9e9e9e"];
    for (let i = 0; i < 90; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 1 + Math.random() * 6;
      particlesRef.current.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 40 + Math.random() * 40, size: 2 + Math.random() * 5, color: colors[i % colors.length] });
    }
  };

  const markCashedOut = useCallback((mult: number, payout: number, crashPoint: number | undefined, newBalance?: number) => {
    setHasCashedOut(true);
    hasCashedOutRef.current = true;
    setCashOutMultiplier(mult);
    setCashOutPayout(payout);
    if (crashPoint) crashPointRef.current = crashPoint;
    gameIdRef.current = null;
    stopPolling();
    refreshUser(newBalance);
    const { x, y } = rocketPosRef.current;
    setParachute({ x, y, amount: payout, id: Date.now() });
    sfx.cashout();
    hapticFeedback("heavy");
  }, [hapticFeedback, refreshUser, stopPolling]);

  const handleCrash = useCallback((finalCrashPoint: number) => {
    if (phaseRef.current === "crashed") return;
    clearAllTimers();
    stopEngine();
    phaseRef.current = "crashed";
    setPhase("crashed");
    setMultiplier(finalCrashPoint);
    crashAtRef.current = Date.now();
    explode();
    sfx.explosion();
    hapticFeedback("heavy");
    if (hasBetRef.current && !hasCashedOutRef.current) setTimeout(() => sfx.lose(), 400);
    setHistory((prev) => [finalCrashPoint, ...prev.slice(0, 19)]);
    if (gameIdRef.current) refreshUser();
    gameIdRef.current = null;
    phaseTimerRef.current = setTimeout(() => startBettingPhaseRef.current(), CRASH_DISPLAY_TIME);
  }, [clearAllTimers, hapticFeedback, refreshUser]);
  handleCrashRef.current = handleCrash;

  const pollStatus = useCallback(async () => {
    const gameId = gameIdRef.current;
    if (!gameId || hasCashedOutRef.current) return;
    try {
      const res = await fetch(`/api/games/crash/${gameId}/status`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.cashedOut && !hasCashedOutRef.current) {
        markCashedOut(Number(data.cashoutAt ?? data.multiplier), Number(data.payout ?? 0), data.crashPoint, data.newBalance);
      } else if (data.crashed && typeof data.crashPoint === "number") {
        handleCrashRef.current(data.crashPoint);
      }
    } catch {
      /* network hiccup: the next poll retries */
    }
  }, [markCashedOut]);

  const startRunningPhase = useCallback(async () => {
    clearAllTimers();
    crashPointRef.current = 0;
    gameIdRef.current = null;
    setParachute(null);

    if (hasBetRef.current) {
      try {
        const res = await apiRequest("POST", "/api/games/crash/start", {
          amount: lastBetAmountRef.current,
          currency: "stars",
          ...(autoCashoutRef.current ? { autoCashout: autoCashoutAtRef.current } : {}),
        });
        const data = await res.json();
        gameIdRef.current = data.gameId;
        refreshUser(data.newBalance);
      } catch (error) {
        toast({ title: "Ставка не принята", description: apiErrorText(error), variant: "destructive" });
        setHasBet(false);
        hasBetRef.current = false;
      }
    }

    if (!gameIdRef.current) {
      // No money involved: a purely visual round
      crashPointRef.current = Math.max(1.01, Math.floor((0.97 / (1 - Math.random())) * 100) / 100);
    } else {
      pollRef.current = setInterval(pollStatus, STATUS_POLL_MS);
    }

    startTimeRef.current = Date.now();
    phaseRef.current = "running";
    setPhase("running");
    sfx.launch();
    engineStopRef.current = startEngine();
  }, [clearAllTimers, pollStatus, refreshUser, toast]);

  const startPreparingPhase = useCallback(() => {
    clearAllTimers();
    setPhase("preparing");
    phaseRef.current = "preparing";
    phaseTimerRef.current = setTimeout(() => { void startRunningPhase(); }, PREPARING_TIME);
  }, [clearAllTimers, startRunningPhase]);

  const startBettingPhase = useCallback(() => {
    clearAllTimers();
    setPhase("betting");
    phaseRef.current = "betting";
    setMultiplier(1.0);
    setHasCashedOut(false);
    hasCashedOutRef.current = false;
    cashingOutRef.current = false;
    setCashOutMultiplier(0);
    setCashOutPayout(0);
    setParachute(null);
    crashPointRef.current = 0;
    gameIdRef.current = null;
    particlesRef.current = [];

    // A bet made during the previous round goes into this one
    const carry = queuedRef.current;
    setQueued(false);
    queuedRef.current = false;
    setHasBet(carry);
    hasBetRef.current = carry;

    setPhaseTimeLeft(BETTING_TIME);
    let timeLeft = BETTING_TIME;
    let lastSecond = Math.ceil(timeLeft / 1000);
    countdownIntervalRef.current = setInterval(() => {
      timeLeft -= 100;
      setPhaseTimeLeft(Math.max(0, timeLeft));
      const sec = Math.ceil(timeLeft / 1000);
      if (sec !== lastSecond) { lastSecond = sec; if (sec <= 3 && sec > 0) sfx.tick(); }
    }, 100);
    phaseTimerRef.current = setTimeout(startPreparingPhase, BETTING_TIME);
  }, [clearAllTimers, startPreparingPhase]);
  startBettingPhaseRef.current = startBettingPhase;

  const validAmount = (amount: number) => {
    if (amount > balance) { toast({ title: "Недостаточно звёзд", variant: "destructive" }); return false; }
    if (amount < gameConfig.minBet || amount > gameConfig.maxBet) {
      toast({ title: `Ставка от ${formatStars(gameConfig.minBet)} до ${formatStars(gameConfig.maxBet)} ★`, variant: "destructive" });
      return false;
    }
    return true;
  };

  const placeBet = () => {
    if (!validAmount(betAmount)) return;
    setLastBetAmount(betAmount);
    lastBetAmountRef.current = betAmount;
    sfx.chips();
    hapticFeedback("medium");
    if (phaseRef.current === "betting") {
      setHasBet(true);
      hasBetRef.current = true;
    } else {
      setQueued(true);
      queuedRef.current = true;
    }
  };

  const cancelBet = () => {
    sfx.click();
    if (phaseRef.current === "betting") { setHasBet(false); hasBetRef.current = false; }
    setQueued(false);
    queuedRef.current = false;
  };

  const cashOut = useCallback(async () => {
    const gameId = gameIdRef.current;
    if (phaseRef.current !== "running" || !gameId || hasCashedOutRef.current || cashingOutRef.current) return;
    cashingOutRef.current = true;
    try {
      const res = await apiRequest("POST", "/api/games/crash/cashout", { gameId });
      const data = await res.json();
      if (data.success) markCashedOut(Number(data.multiplier), Number(data.payout), data.crashPoint, data.newBalance);
      else if (data.crashed) handleCrashRef.current(data.crashPoint);
    } catch (error) {
      toast({ title: "Ошибка", description: apiErrorText(error), variant: "destructive" });
    } finally {
      cashingOutRef.current = false;
    }
  }, [markCashedOut, toast]);

  // Multiplier clock
  useEffect(() => {
    if (phase !== "running") return;
    let raf = 0;
    const loop = () => {
      const current = multiplierAt(Date.now() - startTimeRef.current);
      setMultiplier(current);
      if (crashPointRef.current > 0 && current >= crashPointRef.current) {
        handleCrashRef.current(crashPointRef.current);
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  useEffect(() => {
    startBettingPhaseRef.current();
    return () => { clearAllTimers(); stopEngine(); };
  }, [clearAllTimers]);

  // Scene drawing (stars, trail, rocket, flame, explosion)
  useEffect(() => {
    const draw = () => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) { animationRef.current = requestAnimationFrame(draw); return; }
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(rect.width * dpr)) { canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const w = rect.width, h = rect.height;
      const ph = phaseRef.current;
      const m = multRef.current;
      const now = Date.now();

      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#05061a");
      g.addColorStop(0.6, "#0d1240");
      g.addColorStop(1, ph === "crashed" ? "#3a0d1a" : "#1b1f6b");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // stars drift down-left while flying
      const speed = ph === "running" ? 0.0006 * Math.min(6, m) : 0.00005;
      for (const s of starsRef.current) {
        s.x -= speed * s.size;
        s.y += speed * s.size * 0.8;
        if (s.x < 0) s.x += 1;
        if (s.y > 1) s.y -= 1;
        const a = 0.45 + 0.55 * Math.abs(Math.sin(now / 700 + s.tw));
        ctx.fillStyle = `rgba(255,255,255,${a})`;
        ctx.fillRect(s.x * w, s.y * h, s.size, s.size);
      }

      if (ph === "running" || ph === "crashed") {
        const pad = 26;
        const t = ph === "running" ? (now - startTimeRef.current) / 1000 : Math.log(Math.max(1, m)) / 0.1;
        const tMax = Math.max(8, t * 1.15);
        const mMax = Math.max(2, m * 1.25);
        const pt = (tt: number) => {
          const mm = Math.exp(0.1 * tt);
          return { x: pad + (tt / tMax) * (w - pad * 2.6), y: h - pad - ((mm - 1) / (mMax - 1)) * (h - pad * 3) };
        };
        // trail with glow and fill
        const steps = 60;
        const path = Array.from({ length: steps + 1 }, (_, i) => pt((t * i) / steps));
        const fill = ctx.createLinearGradient(0, h, 0, 0);
        fill.addColorStop(0, "rgba(255,120,60,0)");
        fill.addColorStop(1, ph === "crashed" ? "rgba(255,60,60,.25)" : "rgba(255,170,60,.28)");
        ctx.beginPath();
        ctx.moveTo(path[0].x, h - pad);
        path.forEach((p) => ctx.lineTo(p.x, p.y));
        ctx.lineTo(path[path.length - 1].x, h - pad);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.beginPath();
        path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.strokeStyle = ph === "crashed" ? "#ff5a5a" : "#ffb347";
        ctx.lineWidth = 4;
        ctx.shadowColor = ctx.strokeStyle;
        ctx.shadowBlur = 14;
        ctx.stroke();
        ctx.shadowBlur = 0;

        const end = path[path.length - 1];
        const prev = path[Math.max(0, path.length - 4)];
        const angle = Math.atan2(end.y - prev.y, end.x - prev.x);
        rocketPosRef.current = { x: end.x, y: end.y, angle };

        if (ph === "running") {
          // exhaust particles
          for (let i = 0; i < 3; i++) {
            particlesRef.current.push({
              x: end.x - Math.cos(angle) * 22, y: end.y - Math.sin(angle) * 22,
              vx: -Math.cos(angle) * (1 + Math.random() * 2) + (Math.random() - 0.5), vy: -Math.sin(angle) * (1 + Math.random() * 2) + (Math.random() - 0.5),
              life: 0, max: 18 + Math.random() * 14, size: 3 + Math.random() * 4, color: Math.random() < 0.5 ? "#ffd54f" : "#ff7043",
            });
          }
          drawRocket(ctx, end.x, end.y, angle, now);
        }
      }

      // particles
      const ps = particlesRef.current;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.vx *= 0.98; p.life++;
        if (p.life > p.max) { ps.splice(i, 1); continue; }
        ctx.globalAlpha = 1 - p.life / p.max;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1 - p.life / p.max / 2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // shockwave after the crash
      if (ph === "crashed") {
        const k = (now - crashAtRef.current) / 600;
        if (k < 1) {
          const { x, y } = rocketPosRef.current;
          ctx.strokeStyle = `rgba(255,220,150,${1 - k})`;
          ctx.lineWidth = 6 * (1 - k);
          ctx.beginPath();
          ctx.arc(x, y, 10 + k * 90, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      animationRef.current = requestAnimationFrame(draw);
    };
    animationRef.current = requestAnimationFrame(draw);
    return () => { if (animationRef.current) cancelAnimationFrame(animationRef.current); };
  }, []);

  const inRound = phase === "running" && hasBet && !hasCashedOut && !!gameIdRef.current;
  const potential = Math.floor(lastBetAmount * multiplier * 100) / 100;
  const secondsLeft = Math.ceil(phaseTimeLeft / 1000);
  const myRowMult = hasCashedOut ? cashOutMultiplier : phase === "running" ? multiplier : null;
  const showMe = hasBet && phase !== "betting" ? true : hasBet;

  let mainLabel = `Поставить ${formatStars(betAmount)} ★`;
  let mainAction: () => void = placeBet;
  let mainStyle = "from-[#3d8bff] to-[#2f5bff]";
  if (phase === "betting" && hasBet) { mainLabel = "Отменить ставку"; mainAction = cancelBet; mainStyle = "from-[#ff5c5c] to-[#d73a3a]"; }
  else if (inRound) { mainLabel = `Забрать ${formatStars(potential)} ★`; mainAction = () => void cashOut(); mainStyle = "from-[#ffb020] to-[#ff7a00]"; }
  else if (phase !== "betting") {
    if (queued) { mainLabel = "Отменить ставку"; mainAction = cancelBet; mainStyle = "from-[#ff5c5c] to-[#d73a3a]"; }
    else { mainLabel = "Сделать ставку на следующий раунд"; mainAction = placeBet; }
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#05061a]" data-testid="page-crash-game">
      <GameHeader title="Ракета" balance={balance} onBack={onBack} gameType="crash" schemaGameType="crash" />

      {/* History */}
      <div className="flex gap-1.5 overflow-x-auto hide-scrollbar px-3 py-2 flex-shrink-0">
        {history.length === 0 && <span className="text-xs text-white/40">История раундов появится здесь</span>}
        {history.map((h, i) => (
          <motion.span
            key={`${history.length - i}`}
            initial={i === 0 ? { scale: 0, opacity: 0 } : false}
            animate={{ scale: 1, opacity: 1 }}
            className={`px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap ${h >= 10 ? "bg-[#ffb020]/25 text-[#ffcf6b]" : h >= 2 ? "bg-[#3d8bff]/25 text-[#8db8ff]" : "bg-white/10 text-white/60"}`}
            data-testid={`history-item-${i}`}
          >
            {fmtX(h)}
          </motion.span>
        ))}
      </div>

      {/* Stage */}
      <div ref={stageRef} className="relative mx-3 rounded-2xl overflow-hidden flex-1 min-h-[220px] border border-white/10">
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" data-testid="crash-canvas" />

        {(phase === "running" || phase === "crashed") && (
          <div className="absolute top-3 left-4 pointer-events-none">
            <div className={`text-5xl font-black tabular-nums ${phase === "crashed" ? "text-[#ff5a5a]" : "text-white"}`} style={{ textShadow: "0 4px 20px rgba(0,0,0,.6)" }} data-testid="multiplier-display">
              {fmtX(multiplier)}
            </div>
            {phase === "crashed" && <div className="text-[#ff8a8a] font-bold">Ракета взорвалась</div>}
            {hasCashedOut && <div className="text-[#ffcf6b] font-bold">Вы забрали {formatStars(cashOutPayout)} ★</div>}
          </div>
        )}

        {/* Countdown */}
        <AnimatePresence>
          {(phase === "betting" || phase === "preparing") && (
            <motion.div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, scale: 1.3 }}>
              <div className="relative w-28 h-28">
                <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
                  <circle cx="50" cy="50" r="44" stroke="rgba(255,255,255,.12)" strokeWidth="7" fill="none" />
                  <circle cx="50" cy="50" r="44" stroke="#3d8bff" strokeWidth="7" fill="none" strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 44} strokeDashoffset={2 * Math.PI * 44 * (1 - (phase === "betting" ? phaseTimeLeft / BETTING_TIME : 0))} />
                </svg>
                <div className="absolute inset-0 flex items-center justify-center">
                  <motion.span key={phase === "betting" ? secondsLeft : "go"} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="text-4xl font-black text-white">
                    {phase === "betting" ? secondsLeft : "🚀"}
                  </motion.span>
                </div>
              </div>
              <div className="mt-3 text-white/80 font-semibold">{phase === "betting" ? "Приём ставок" : "Запуск!"}</div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Parachute with the winnings */}
        <AnimatePresence>
          {parachute && (
            <motion.div
              key={parachute.id}
              className="absolute pointer-events-none flex flex-col items-center"
              style={{ left: parachute.x - 30, top: parachute.y - 50 }}
              initial={{ y: 0, opacity: 0, scale: 0.4 }}
              animate={{ y: 160, opacity: [0, 1, 1, 0.9], scale: 1, rotate: [0, -6, 6, -4, 0] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 3.2, ease: "easeOut" }}
            >
              <svg width="60" height="54" viewBox="0 0 60 54">
                <path d="M4 22 Q30 -8 56 22 Q49 17 43 22 Q37 17 30 22 Q23 17 17 22 Q11 17 4 22Z" fill="#ff5c8a" stroke="#fff" strokeWidth="1.5" />
                <path d="M4 22 L27 46 M17 22 L28 46 M43 22 L32 46 M56 22 L33 46" stroke="#fff" strokeWidth="1" opacity=".8" />
                <rect x="24" y="44" width="12" height="9" rx="2" fill="#ffcf6b" />
              </svg>
              <div className="mt-0.5 px-2 py-0.5 rounded-full bg-black/60 text-[#ffcf6b] text-xs font-black">+{formatStars(parachute.amount)} ★</div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bet sheet */}
      <div className="flex-shrink-0 mt-2 rounded-t-3xl bg-[#11132b] border-t border-white/10 px-4 pt-3 pb-5 space-y-2.5">
        <div className="text-white font-bold">Ставка в Ракете</div>

        <div className="flex items-center gap-2">
          <button onClick={() => { sfx.click(); setBetAmount((v) => Math.max(gameConfig.minBet, Math.round(v / 2))); }} className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"><Minus className="w-4 h-4" /></button>
          <div className="flex-1 h-10 rounded-xl bg-black/40 flex items-center justify-center gap-1">
            <input
              type="number"
              inputMode="decimal"
              value={betAmount}
              onChange={(e) => setBetAmount(Math.max(0, parseFloat(e.target.value) || 0))}
              className="w-24 bg-transparent text-center text-white text-lg font-bold outline-none"
              data-testid="input-bet-amount"
            />
            <span className="text-[#ffcf6b]">★</span>
          </div>
          <button onClick={() => { sfx.click(); setBetAmount((v) => Math.min(gameConfig.maxBet, v * 2)); }} className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"><Plus className="w-4 h-4" /></button>
        </div>

        <div className="flex gap-1.5">
          {CHIPS.map((c) => (
            <button key={c} onClick={() => { sfx.chips(); setBetAmount(c); }} className={`flex-1 h-8 rounded-lg text-sm font-bold ${betAmount === c ? "bg-[#3d8bff] text-white" : "bg-white/10 text-white/80"}`}>{c}</button>
          ))}
          <button onClick={() => { sfx.chips(); setBetAmount(Math.floor(Math.min(balance, gameConfig.maxBet))); }} className="flex-1 h-8 rounded-lg text-sm font-bold bg-white/10 text-white/80">Всё</button>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-black/30 px-3 h-11">
          <div className="flex items-center gap-2">
            <Switch checked={autoCashout} onCheckedChange={(v) => { sfx.click(); setAutoCashout(v); }} disabled={hasBet || queued} data-testid="switch-auto-cashout" />
            <span className="text-sm text-white/80">Автовывод</span>
          </div>
          <div className="flex items-center gap-1">
            <button disabled={hasBet || queued} onClick={() => setAutoCashoutAt((v) => Math.max(1.1, Math.round((v - 0.1) * 100) / 100))} className="w-7 h-7 rounded bg-white/10 text-white flex items-center justify-center"><Minus className="w-3 h-3" /></button>
            <span className="w-14 text-center text-white font-bold tabular-nums" data-testid="input-auto-cashout">{autoCashoutAt.toFixed(2).replace(".", ",")}</span>
            <button disabled={hasBet || queued} onClick={() => setAutoCashoutAt((v) => Math.min(1000, Math.round((v + 0.1) * 100) / 100))} className="w-7 h-7 rounded bg-white/10 text-white flex items-center justify-center"><Plus className="w-3 h-3" /></button>
          </div>
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={mainAction}
          className={`w-full h-13 py-3.5 rounded-2xl font-black text-white text-base bg-gradient-to-r ${mainStyle} shadow-lg`}
          data-testid={inRound ? "button-cash-out" : "button-place-bet"}
        >
          {mainLabel}
        </motion.button>

        {/* Players */}
        <div className="rounded-xl bg-black/30 px-3 py-2">
          <div className="text-xs text-white/50 mb-1">Игроков {showMe ? 1 : 0} · банк {formatStars(showMe ? lastBetAmount : 0)} ★</div>
          {showMe ? (
            <div className="flex items-center justify-between text-sm">
              <span className="text-white font-semibold">Вы</span>
              <span className="text-white/70">{formatStars(lastBetAmount)} ★</span>
              <span className={hasCashedOut ? "text-[#ffcf6b] font-bold" : "text-white/60"}>{myRowMult ? fmtX(myRowMult) : "—"}</span>
              <span className={hasCashedOut ? "text-[#7dff9a] font-bold" : phase === "crashed" ? "text-[#ff8a8a]" : "text-white/60"}>
                {hasCashedOut ? `${formatStars(cashOutPayout)} ★` : phase === "crashed" ? "0 ★" : myRowMult ? `${formatStars(potential)} ★` : "—"}
              </span>
            </div>
          ) : (
            <div className="text-xs text-white/40">{queued ? `Ставка ${formatStars(lastBetAmount)} ★ на следующий раунд` : "Ставок пока нет"}</div>
          )}
        </div>
      </div>
    </div>
  );
}

function drawRocket(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, now: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // flame
  const f = 14 + Math.sin(now / 40) * 4;
  const fl = ctx.createLinearGradient(-14, 0, -14 - f, 0);
  fl.addColorStop(0, "#fff3b0");
  fl.addColorStop(0.4, "#ffb020");
  fl.addColorStop(1, "rgba(255,80,0,0)");
  ctx.fillStyle = fl;
  ctx.beginPath();
  ctx.moveTo(-14, -6);
  ctx.quadraticCurveTo(-14 - f, 0, -14, 6);
  ctx.closePath();
  ctx.fill();
  // fins
  ctx.fillStyle = "#ff4d6d";
  ctx.beginPath(); ctx.moveTo(-10, -7); ctx.lineTo(-18, -15); ctx.lineTo(-4, -7); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-10, 7); ctx.lineTo(-18, 15); ctx.lineTo(-4, 7); ctx.fill();
  // body
  const body = ctx.createLinearGradient(0, -8, 0, 8);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(1, "#b9c3d9");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-14, -7);
  ctx.lineTo(8, -7);
  ctx.quadraticCurveTo(22, 0, 8, 7);
  ctx.lineTo(-14, 7);
  ctx.closePath();
  ctx.fill();
  // nose and window
  ctx.fillStyle = "#ff4d6d";
  ctx.beginPath(); ctx.moveTo(10, -6); ctx.quadraticCurveTo(22, 0, 10, 6); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#3d8bff";
  ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.2; ctx.stroke();
  ctx.restore();
}
