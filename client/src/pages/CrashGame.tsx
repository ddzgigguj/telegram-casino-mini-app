import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect, useRef, useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Minus, Plus, Volume2, VolumeX, ShieldCheck, HelpCircle, X } from "lucide-react";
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

const BETTING_TIME = 8000;
const PREPARING_TIME = 1200;
const CRASH_DISPLAY_TIME = 3200;
const STATUS_POLL_MS = 300;
const CHIPS = [50, 100, 500, 1000];

// Same curve the server uses: multiplier(t) = e^(0.1 * t_seconds)
function multiplierAt(elapsedMs: number) {
  return Math.floor(Math.exp((0.1 * Math.max(0, elapsedMs)) / 1000) * 100) / 100;
}
const fmtX = (m: number) => m.toFixed(2).replace(".", ",") + "×";

interface Star { x: number; y: number; size: number; tw: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; smoke?: boolean }

export function CrashGame({ balance, onBalanceChange, onBack }: CrashGameProps) {
  const gameConfig = starsGameConfig("crash");
  const { hapticFeedback, user } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame, settings, toggleSound } = useAudio();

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
  const [chute, setChute] = useState<{ x: number; y: number; amount: number; id: number } | null>(null);
  const [ejected, setEjected] = useState<{ x: number; y: number; id: number } | null>(null);
  const [history, setHistory] = useState<number[]>([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rocketRef = useRef<HTMLDivElement>(null);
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
    starsRef.current = Array.from({ length: 110 }, () => ({ x: Math.random(), y: Math.random(), size: Math.random() * 1.6 + 0.4, tw: Math.random() * Math.PI * 2 }));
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
    const colors = ["#fff7c2", "#ffd54f", "#ff9800", "#ff5722", "#8d8fb0"];
    for (let i = 0; i < 100; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 1 + Math.random() * 7;
      particlesRef.current.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0, max: 40 + Math.random() * 45, size: 2 + Math.random() * 6, color: colors[i % colors.length] });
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
    setChute({ x, y, amount: payout, id: Date.now() });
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
    const { x, y } = rocketPosRef.current;
    setEjected({ x, y, id: Date.now() });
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
    setChute(null);
    setEjected(null);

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
    setChute(null);
    setEjected(null);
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

  const placeBet = () => {
    if (betAmount > balance) { toast({ title: "Недостаточно звёзд", variant: "destructive" }); return; }
    if (betAmount < gameConfig.minBet || betAmount > gameConfig.maxBet) {
      toast({ title: `Ставка от ${formatStars(gameConfig.minBet)} до ${formatStars(gameConfig.maxBet)} ★`, variant: "destructive" });
      return;
    }
    setLastBetAmount(betAmount);
    lastBetAmountRef.current = betAmount;
    sfx.chips();
    hapticFeedback("medium");
    setSheetOpen(false);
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

  // Scene: stars and speed streaks on canvas; the rocket is an SVG moved from here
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

      ctx.clearRect(0, 0, w, h);

      // Rocket pose: idle on the left before launch, climbing and tilting up as the multiplier grows
      const k = ph === "running" || ph === "crashed" ? Math.min(1, Math.log(Math.max(1, m)) / Math.log(4)) : 0;
      const bob = Math.sin(now / 260) * 4;
      const x = w * (0.28 + 0.27 * k);
      const y = h * (0.66 - 0.2 * k) + bob;
      const angle = -(8 + 32 * k) * (Math.PI / 180);
      if (ph !== "crashed") rocketPosRef.current = { x, y, angle };
      const el = rocketRef.current;
      if (el) {
        el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${angle}rad)`;
        el.style.opacity = ph === "crashed" ? "0" : "1";
      }

      // Stars; streaks while flying
      const flying = ph === "running";
      const speed = flying ? 0.004 + 0.002 * Math.min(5, m) : 0.0002;
      for (const s of starsRef.current) {
        s.x -= speed * s.size;
        s.y += speed * s.size * 0.55;
        if (s.x < 0) { s.x += 1; s.y = Math.random(); }
        if (s.y > 1) s.y -= 1;
        const a = 0.35 + 0.5 * Math.abs(Math.sin(now / 800 + s.tw));
        if (flying && s.size > 1.1) {
          ctx.strokeStyle = `rgba(255,255,255,${a * 0.6})`;
          ctx.lineWidth = s.size * 0.7;
          ctx.beginPath();
          ctx.moveTo(s.x * w, s.y * h);
          ctx.lineTo(s.x * w + 26 * s.size, s.y * h - 14 * s.size);
          ctx.stroke();
        } else {
          ctx.fillStyle = `rgba(255,255,255,${a})`;
          ctx.fillRect(s.x * w, s.y * h, s.size, s.size);
        }
      }

      // Smoke trail behind the rocket
      if (flying) {
        const tx = x - Math.cos(angle) * 62, ty = y - Math.sin(angle) * 62;
        for (let i = 0; i < 2; i++) {
          particlesRef.current.push({ x: tx, y: ty, vx: -2.2 - Math.random() * 1.5, vy: 0.6 + Math.random() * 0.8, life: 0, max: 50 + Math.random() * 25, size: 7 + Math.random() * 6, color: "#e9ecf5", smoke: true });
        }
        particlesRef.current.push({ x: tx, y: ty, vx: -1.5, vy: 0.3, life: 0, max: 10, size: 6, color: "#ffcf6b" });
      }

      const ps = particlesRef.current;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.x += p.vx; p.y += p.vy; p.life++;
        if (!p.smoke) { p.vy += 0.05; p.vx *= 0.98; }
        if (p.life > p.max) { ps.splice(i, 1); continue; }
        const t = p.life / p.max;
        ctx.globalAlpha = p.smoke ? 0.45 * (1 - t) : 1 - t;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.smoke ? p.size * (1 + t * 1.8) : p.size * (1 - t / 2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      if (ph === "crashed") {
        const kk = (now - crashAtRef.current) / 600;
        if (kk < 1) {
          const p = rocketPosRef.current;
          ctx.fillStyle = `rgba(255,240,200,${0.6 * (1 - kk)})`;
          ctx.beginPath(); ctx.arc(p.x, p.y, 20 + kk * 60, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = `rgba(255,200,120,${1 - kk})`;
          ctx.lineWidth = 6 * (1 - kk);
          ctx.beginPath(); ctx.arc(p.x, p.y, 10 + kk * 110, 0, Math.PI * 2); ctx.stroke();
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
  const roundOver = phase === "crashed";
  const bigTopLeft = roundOver || hasCashedOut;
  const showMe = hasBet;
  const myMult = hasCashedOut ? cashOutMultiplier : phase === "running" && hasBet ? multiplier : null;

  // The main button, as in the reference: one wide button whose meaning follows the round
  let main: { title: string; sub?: string; onClick: () => void; style: string; testId: string };
  if (phase === "betting" && hasBet) main = { title: "Отменить ставку", sub: `${formatStars(lastBetAmount)} ★`, onClick: cancelBet, style: "muted", testId: "button-cancel-bet" };
  else if (phase === "betting" || phase === "preparing") main = phase === "preparing" && !hasBet
    ? { title: "Сделать ставку", sub: "на следующий раунд", onClick: () => setSheetOpen(true), style: "", testId: "button-open-bet" }
    : phase === "preparing"
      ? { title: "Ставка принята", sub: `${formatStars(lastBetAmount)} ★`, onClick: () => {}, style: "muted", testId: "button-bet-locked" }
      : { title: "Сделать ставку", onClick: () => setSheetOpen(true), style: "", testId: "button-open-bet" };
  else if (inRound) main = { title: `Забрать ${formatStars(potential)} ★`, onClick: () => void cashOut(), style: "green", testId: "button-cash-out" };
  else if (queued) main = { title: "Отменить ставку", sub: `${formatStars(lastBetAmount)} ★ на следующий раунд`, onClick: cancelBet, style: "muted", testId: "button-cancel-bet" };
  else main = { title: "Сделать ставку", sub: "на следующий раунд", onClick: () => setSheetOpen(true), style: "", testId: "button-open-bet" };

  const emptyText = phase === "betting" ? "Ставок пока нет — поставьте первым" : "В этом раунде без ставок";

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#0f0821]" data-testid="page-crash-game">
      <GameHeader title="Ракета" balance={balance} onBack={onBack} gameType="crash" schemaGameType="crash" />

      {/* Top bar: sound, history, fairness, rules */}
      <div className="flex items-center gap-2 px-3 py-2 flex-shrink-0">
        <button onClick={toggleSound} className="w-8 h-8 flex items-center justify-center text-white/80" aria-label="Звук">
          {settings.soundEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
        </button>
        <div className="flex-1 flex gap-1.5 overflow-x-auto hide-scrollbar">
          {history.length === 0 && <span className="text-xs text-white/40 py-1">История раундов</span>}
          {history.map((h, i) => (
            <motion.span
              key={history.length - i}
              initial={i === 0 ? { scale: 0, opacity: 0 } : false}
              animate={{ scale: 1, opacity: 1 }}
              className={`px-2 py-1 rounded-lg text-xs font-bold whitespace-nowrap ${h >= 10 ? "bg-[#57400d] text-[#ffdb85]" : "bg-[#2a1c4c] text-[#c9b8ff]"}`}
              data-testid={`history-item-${i}`}
            >
              {fmtX(h)}
            </motion.span>
          ))}
        </div>
        <button onClick={() => setRulesOpen(true)} className="w-8 h-8 flex items-center justify-center text-white/80" aria-label="Честная игра"><ShieldCheck className="w-5 h-5" /></button>
        <button onClick={() => setRulesOpen(true)} className="w-8 h-8 flex items-center justify-center text-white/80" aria-label="Правила"><HelpCircle className="w-5 h-5" /></button>
      </div>

      {/* Stage */}
      <div className="relative flex-1 min-h-[260px] overflow-hidden" style={{ background: "radial-gradient(90% 60% at 75% 20%, #4b1d8f 0%, #26104f 45%, #120a2b 80%)" }}>
        <svg viewBox="0 0 100 100" className="absolute right-[-12%] top-[4%] w-[46%] pointer-events-none opacity-90" aria-hidden="true">
          <defs><linearGradient id="cr-pl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffd98a" /><stop offset="1" stopColor="#e0335f" /></linearGradient></defs>
          <circle cx="50" cy="50" r="30" fill="url(#cr-pl)" /><circle cx="40" cy="40" r="6" fill="#fff" opacity=".18" /><circle cx="60" cy="62" r="4" fill="#8f1a4c" opacity=".35" />
          <ellipse cx="50" cy="52" rx="48" ry="9" fill="none" stroke="#ffe7b8" strokeWidth="2.5" opacity=".7" transform="rotate(-16 50 52)" />
        </svg>
        <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" data-testid="crash-canvas" />

        {/* Clouds before the launch */}
        <AnimatePresence>
          {(phase === "betting" || phase === "preparing") && (
            <motion.div className="absolute inset-x-0 bottom-0 h-24 pointer-events-none" initial={{ y: 80, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 120, opacity: 0, transition: { duration: 0.9 } }}>
              <Clouds />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Rocket with its pilot */}
        <div ref={rocketRef} className="absolute left-0 top-0 pointer-events-none" style={{ willChange: "transform" }}>
          <RocketRider flame={phase === "running"} />
        </div>

        {/* Multiplier */}
        {phase === "running" && !hasCashedOut && (
          <div className="absolute inset-x-0 top-3 text-center pointer-events-none">
            <span className="font-display text-[56px] leading-none font-black text-white tabular-nums" style={{ textShadow: "0 6px 24px rgba(0,0,0,.5)" }} data-testid="multiplier-display">{fmtX(multiplier)}</span>
          </div>
        )}
        {bigTopLeft && (
          <div className="absolute left-4 top-3 pointer-events-none">
            <div className={`font-display text-[48px] leading-none font-black tabular-nums ${roundOver ? "text-white/25" : "text-white"}`} data-testid="multiplier-display">{fmtX(multiplier)}</div>
            {hasCashedOut && <div className="mt-1 text-white/90 font-semibold">Вы забрали {formatStars(cashOutPayout)} ★</div>}
          </div>
        )}

        {/* Countdown ring */}
        <AnimatePresence>
          {phase === "betting" && (
            <motion.div className="absolute right-[14%] top-[28%] w-24 h-24 pointer-events-none" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.4 }}>
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90">
                <circle cx="50" cy="50" r="44" stroke="rgba(255,255,255,.08)" strokeWidth="5" fill="rgba(20,10,44,.65)" />
                <circle cx="50" cy="50" r="44" stroke="#ffce6b" strokeWidth="5" fill="none" strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 44} strokeDashoffset={2 * Math.PI * 44 * (1 - phaseTimeLeft / BETTING_TIME)} />
              </svg>
              <div className="absolute inset-0 flex items-center justify-center">
                <motion.span key={secondsLeft} initial={{ scale: 1.5, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="font-display text-5xl font-black text-white">{secondsLeft}</motion.span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Cash-out bubble falling on a parachute */}
        <AnimatePresence>
          {chute && (
            <motion.div
              key={chute.id}
              className="absolute pointer-events-none flex flex-col items-center"
              style={{ left: chute.x - 40, top: chute.y + 10 }}
              initial={{ opacity: 0, scale: 0.4, y: 0, x: 0 }}
              animate={{ opacity: [0, 1, 1, 0.9], scale: 1, y: 140, x: -60 }}
              transition={{ duration: 4, ease: "easeOut" }}
            >
              <ChuteIcon size={30} />
              <div className="mt-0.5 px-2 py-0.5 rounded-full border border-[#3df0a2] bg-[#0f2a22]/90 text-white text-xs font-bold">{formatStars(chute.amount)} ★</div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* After the crash the pilot floats down */}
        <AnimatePresence>
          {ejected && (
            <motion.div
              key={ejected.id}
              className="absolute pointer-events-none"
              style={{ left: ejected.x - 50, top: ejected.y - 110 }}
              initial={{ y: 20, scale: 0.5, opacity: 0 }}
              animate={{ y: [20, -20, 120], scale: 1, opacity: 1, rotate: [0, -8, 6, -4, 0] }}
              transition={{ duration: CRASH_DISPLAY_TIME / 1000, ease: "easeOut" }}
            >
              <PilotOnChute />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom panel */}
      <div className="flex-shrink-0 px-3.5 pt-3.5 pb-5 space-y-3 bg-[#180f2e] rounded-t-3xl -mt-5 relative z-10 shadow-[inset_0_1px_0_rgba(255,255,255,.12)]">
        <motion.button
          whileTap={{ scale: 0.97 }}
          onClick={main.onClick}
          className={`gs-cta !flex-col !gap-0 py-2 ${main.style === "muted" ? "!bg-[#33235a] !text-white !shadow-none" : main.style}`}
          data-testid={main.testId}
        >
          <div className="text-base leading-tight">{main.title}</div>
          {main.sub && <div className="text-xs font-body font-medium opacity-75 leading-tight mt-0.5">{main.sub}</div>}
        </motion.button>

        {showMe ? (
          <div>
            <div className="text-xs text-white/60 mb-1.5">Игроков 1 · банк <b className="text-white">{formatStars(lastBetAmount)}</b> ★</div>
            <div className={`flex items-center gap-3 rounded-xl px-3 py-2 border ${hasCashedOut ? "border-[#3df0a2]/50 bg-[#123327]" : "border-[#ffce6b]/50 bg-[#2a1c4c]"}`}>
              {user?.photoUrl
                ? <img src={user.photoUrl} alt="" className="w-9 h-9 rounded-full object-cover" />
                : <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#ffce6b] to-[#e0335f] flex items-center justify-center text-white font-bold">{(user?.firstName ?? "Я").slice(0, 1)}</div>}
              <div className="flex-1">
                <div className="text-white font-semibold text-sm">Вы</div>
                <div className="text-white/70 text-xs">{formatStars(lastBetAmount)} ★</div>
              </div>
              {myMult && <div className={`text-sm font-bold ${hasCashedOut ? "text-[#3df0a2]" : "text-white/80"}`}>×{myMult.toFixed(2).replace(".", ",")}</div>}
              {(myMult || roundOver) && (
                <div className={`w-20 text-right text-sm font-bold ${hasCashedOut ? "text-[#3df0a2]" : roundOver ? "text-[#ff6b6b]" : "text-white"}`}>
                  {hasCashedOut ? formatStars(cashOutPayout) : roundOver ? "0" : formatStars(potential)} ★
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-white/50">{queued ? `Ставка ${formatStars(lastBetAmount)} ★ на следующий раунд` : emptyText}</div>
        )}
      </div>

      {/* Bet sheet */}
      <AnimatePresence>
        {sheetOpen && (
          <motion.div className="fixed inset-0 z-[70] bg-black/60 flex items-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setSheetOpen(false)}>
            <motion.div
              className="w-full rounded-t-3xl bg-[#1c1236] px-4 pt-3 pb-6 space-y-3"
              initial={{ y: 400 }} animate={{ y: 0 }} exit={{ y: 400 }} transition={{ type: "spring", damping: 28, stiffness: 300 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto w-10 h-1 rounded-full bg-white/20" />
              <div className="flex items-center justify-between">
                <div className="text-white text-lg font-bold">Ставка в Ракете</div>
                <button onClick={() => setSheetOpen(false)} className="text-white/60"><X className="w-5 h-5" /></button>
              </div>

              <div className="rounded-xl bg-[#0d0720] p-1 flex">
                <div className="flex-1 text-center py-2 rounded-lg bg-[#33235a] text-white text-sm font-semibold">Балансом</div>
              </div>

              <div className="text-xs text-white/60">Сумма ставки</div>
              <div className="flex items-center gap-2">
                <button onClick={() => { sfx.click(); setBetAmount((v) => Math.max(gameConfig.minBet, Math.round(v / 2))); }} className="w-11 h-11 rounded-xl bg-[#33235a] text-white flex items-center justify-center"><Minus className="w-4 h-4" /></button>
                <div className="flex-1 h-11 rounded-xl bg-[#0d0720] flex items-center justify-center gap-1">
                  <input type="number" inputMode="decimal" value={betAmount} onChange={(e) => setBetAmount(Math.max(0, parseFloat(e.target.value) || 0))} className="w-28 bg-transparent text-center text-white text-xl font-bold outline-none" data-testid="input-bet-amount" />
                  <span className="text-[#ffc94a]">★</span>
                </div>
                <button onClick={() => { sfx.click(); setBetAmount((v) => Math.min(gameConfig.maxBet, v * 2)); }} className="w-11 h-11 rounded-xl bg-[#33235a] text-white flex items-center justify-center"><Plus className="w-4 h-4" /></button>
              </div>
              <div className="flex gap-1.5">
                {CHIPS.map((c) => (
                  <button key={c} onClick={() => { sfx.chips(); setBetAmount(c); }} className={`flex-1 h-9 rounded-lg text-sm font-bold ${betAmount === c ? "bg-[#ffce6b] text-[#3a1c02]" : "bg-[#33235a] text-white/80"}`}>{c}</button>
                ))}
                <button onClick={() => { sfx.chips(); setBetAmount(Math.floor(Math.min(balance, gameConfig.maxBet))); }} className="flex-1 h-9 rounded-lg text-sm font-bold bg-[#33235a] text-white/80">Всё</button>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-[#0d0720] px-3 h-12">
                <div className="flex items-center gap-2">
                  <Switch checked={autoCashout} onCheckedChange={(v) => { sfx.click(); setAutoCashout(v); }} data-testid="switch-auto-cashout" />
                  <span className="text-sm text-white/85">Автовывод</span>
                </div>
                <div className={`flex items-center gap-1 ${autoCashout ? "" : "opacity-40"}`}>
                  <button disabled={!autoCashout} onClick={() => setAutoCashoutAt((v) => Math.max(1.1, Math.round((v - 0.1) * 100) / 100))} className="w-7 h-7 rounded bg-[#33235a] text-white flex items-center justify-center"><Minus className="w-3 h-3" /></button>
                  <span className="w-14 text-center text-white font-bold tabular-nums" data-testid="input-auto-cashout">{autoCashoutAt.toFixed(2).replace(".", ",")}</span>
                  <button disabled={!autoCashout} onClick={() => setAutoCashoutAt((v) => Math.min(1000, Math.round((v + 0.1) * 100) / 100))} className="w-7 h-7 rounded bg-[#33235a] text-white flex items-center justify-center"><Plus className="w-3 h-3" /></button>
                </div>
              </div>

              <motion.button whileTap={{ scale: 0.97 }} onClick={placeBet} className="gs-cta" data-testid="button-place-bet">
                Поставить {formatStars(betAmount)} ★
              </motion.button>
              <div className="text-center text-xs text-white/40">Баланс: {formatStars(balance)} ★</div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rules */}
      <AnimatePresence>
        {rulesOpen && (
          <motion.div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-5" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setRulesOpen(false)}>
            <motion.div className="w-full max-w-sm rounded-2xl bg-[#1c1236] p-4 text-white space-y-2" initial={{ scale: 0.9 }} animate={{ scale: 1 }} onClick={(e) => e.stopPropagation()}>
              <div className="text-lg font-bold">Как играть</div>
              <p className="text-sm text-white/75">Сделайте ставку до старта. Ракета взлетает, множитель растёт. Нажмите «Забрать», пока ракета не взорвалась: выигрыш = ставка × множитель.</p>
              <p className="text-sm text-white/75">Автовывод сам заберёт выигрыш на выбранном множителе — даже если пропадёт связь.</p>
              <p className="text-sm text-white/75">Точка взрыва создаётся на сервере до старта раунда и не передаётся в приложение.</p>
              <button className="w-full mt-2 py-2.5 rounded-xl bg-[#33235a] font-semibold" onClick={() => setRulesOpen(false)}>Понятно</button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Original pilot: a small astronaut fox riding a yellow rocket. */
function RocketRider({ flame }: { flame: boolean }) {
  return (
    <svg width="150" height="96" viewBox="0 0 150 96" style={{ overflow: "visible" }}>
      {flame && (
        <g>
          <path d="M22 60 Q-6 66 22 72 Z" fill="#ffb020"><animate attributeName="d" values="M22 60 Q-6 66 22 72 Z;M22 60 Q-16 66 22 72 Z;M22 60 Q-6 66 22 72 Z" dur="0.18s" repeatCount="indefinite" /></path>
          <path d="M22 62 Q6 66 22 70 Z" fill="#fff3b0" />
        </g>
      )}
      {/* rocket */}
      <path d="M30 56 L18 44 L22 60 Z" fill="#e0335f" />
      <path d="M30 76 L18 88 L22 72 Z" fill="#a3163a" />
      <rect x="22" y="56" width="92" height="20" rx="10" fill="#f6f1ff" /><rect x="22" y="69" width="92" height="7" rx="3.5" fill="#c9bbe8" />
      <rect x="40" y="56" width="6" height="20" fill="#f6b53f" />
      <path d="M110 56 Q142 66 110 76 Z" fill="#f6b53f" />
      <rect x="24" y="58" width="8" height="16" rx="2" fill="#33235a" />
      <circle cx="96" cy="66" r="6" fill="#33235a" />
      <circle cx="96" cy="66" r="3.5" fill="#7fc8ff" />
      {/* pilot: fox in a space helmet */}
      <path d="M52 56 Q50 40 62 34 L78 34 Q90 40 88 56 Z" fill="#ff8a3d" />
      <path d="M60 56 Q62 46 70 46 Q78 46 80 56 Z" fill="#fff" />
      <circle cx="70" cy="26" r="17" fill="rgba(160,210,255,.25)" stroke="#dfe9ff" strokeWidth="2.5" />
      <path d="M58 20 L60 8 L67 17 Z" fill="#ff8a3d" />
      <path d="M82 20 L80 8 L73 17 Z" fill="#ff8a3d" />
      <ellipse cx="70" cy="27" rx="11" ry="10" fill="#ff8a3d" />
      <path d="M62 30 Q70 40 78 30 Q74 34 70 34 Q66 34 62 30Z" fill="#fff" />
      <circle cx="66" cy="25" r="1.8" fill="#1b1b2b" />
      <circle cx="74" cy="25" r="1.8" fill="#1b1b2b" />
      <circle cx="70" cy="31" r="1.6" fill="#1b1b2b" />
      <path d="M58 14 Q64 10 68 14" stroke="#fff" strokeWidth="2" fill="none" opacity=".6" />
      <path d="M86 50 Q100 44 104 54" stroke="#ff8a3d" strokeWidth="6" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function ChuteIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30">
      <path d="M2 12 Q15 -4 28 12 Q24 9 21 12 Q18 9 15 12 Q12 9 9 12 Q6 9 2 12Z" fill="#ffc531" stroke="#fff" strokeWidth="1" />
      <path d="M2 12 L13 24 M9 12 L14 24 M21 12 L16 24 M28 12 L17 24" stroke="#fff" strokeWidth=".8" />
      <circle cx="15" cy="25.5" r="3.5" fill="#8b5cff" />
    </svg>
  );
}

function PilotOnChute() {
  return (
    <svg width="100" height="120" viewBox="0 0 100 120">
      <path d="M8 44 Q50 -10 92 44 Q81 36 71 44 Q61 36 50 44 Q39 36 29 44 Q19 36 8 44Z" fill="#ffc531" stroke="#fff" strokeWidth="2" />
      <path d="M29 44 Q50 4 71 44" fill="#fff" opacity=".9" />
      <path d="M8 44 L42 86 M29 44 L45 86 M71 44 L55 86 M92 44 L58 86" stroke="#e8ecf8" strokeWidth="1.3" />
      <rect x="42" y="84" width="16" height="6" rx="2" fill="#c98a3a" />
      <path d="M38 118 Q36 98 46 92 L54 92 Q64 98 62 118 Z" fill="#ff8a3d" />
      <circle cx="50" cy="96" r="12" fill="rgba(160,210,255,.25)" stroke="#dfe9ff" strokeWidth="2" />
      <ellipse cx="50" cy="97" rx="8" ry="7" fill="#ff8a3d" />
      <circle cx="47" cy="96" r="1.4" fill="#1b1b2b" />
      <circle cx="53" cy="96" r="1.4" fill="#1b1b2b" />
      <path d="M45 100 Q50 104 55 100" stroke="#fff" strokeWidth="1.5" fill="none" />
    </svg>
  );
}

function Clouds() {
  return (
    <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 100" preserveAspectRatio="none">
      <path d="M0 60 Q30 30 60 50 Q80 20 120 45 Q150 25 180 50 Q210 30 250 48 Q280 22 320 46 Q350 30 400 50 L400 100 L0 100Z" fill="#2c1856" />
      <path d="M0 78 Q40 55 80 72 Q110 50 150 70 Q190 52 230 72 Q270 55 310 70 Q350 55 400 72 L400 100 L0 100Z" fill="#1f1040" />
    </svg>
  );
}
