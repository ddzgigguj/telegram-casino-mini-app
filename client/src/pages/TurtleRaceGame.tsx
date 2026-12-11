import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Share2 } from "lucide-react";
import { GameShell, HistoryStrip, type Chip } from "@/components/gs/GameShell";
import { WinFx, type Win } from "@/components/gs/WinFx";
import { StakeRow } from "@/components/BettingPanel";
import { TurtleArt } from "@/components/gs/TileArt";
import { StarIcon } from "@/components/shell/StarIcon";
import { useTelegram } from "@/components/TelegramProvider";
import { starsGameConfig, formatStars } from "@/lib/stars";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAudio } from "@/components/AudioProvider";
import { sfx } from "@/lib/sfx";
import { apiErrorText } from "@/lib/gifts";

interface TurtleRaceGameProps {
  balance: number;
  onBalanceChange: (newBalance: number) => void;
  onBack: () => void;
}

type TurtleColor = "red" | "blue" | "yellow";

const TURTLES: { id: TurtleColor; name: string; shell: string; dark: string; skin: string }[] = [
  { id: "red", name: "Ракета", shell: "#ff4d6d", dark: "#b3203d", skin: "#8bd17c" },
  { id: "blue", name: "Волна", shell: "#3d8bff", dark: "#1f4fb3", skin: "#9ad68c" },
  { id: "yellow", name: "Молния", shell: "#ffc531", dark: "#b88a10", skin: "#86cc78" },
];
const MULTIPLIER = 2.91;
const RACE_MS = 5200;

interface RaceResult {
  selectedTurtle: TurtleColor;
  winner: TurtleColor;
  raceProgress: Record<TurtleColor, number>;
  payout: number;
  isWin: boolean;
  newBalance: number;
}

export function TurtleRaceGame({ balance, onBalanceChange, onBack }: TurtleRaceGameProps) {
  const gameConfig = starsGameConfig("turtle");
  const { hapticFeedback, shareGameResult } = useTelegram();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { setCurrentGame } = useAudio();

  const [selected, setSelected] = useState<TurtleColor>("red");
  const [bet, setBet] = useState(100);
  const [positions, setPositions] = useState<Record<TurtleColor, number>>({ red: 0, blue: 0, yellow: 0 });
  const [phase, setPhase] = useState<"idle" | "countdown" | "racing" | "done">("idle");
  const [count, setCount] = useState(3);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [history, setHistory] = useState<Chip[]>([]);
  const [win, setWin] = useState<Win | null>(null);
  const rafRef = useRef<number>();

  useEffect(() => {
    setCurrentGame("turtle");
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); setCurrentGame("lobby"); };
  }, [setCurrentGame]);

  const busy = phase === "countdown" || phase === "racing";

  const runRace = (data: RaceResult) => {
    // Each turtle gets its own wobbly pace; positions end exactly on the server result
    const pace = TURTLES.map(() => ({ a: 4 + Math.random() * 6, f: 1 + Math.random() * 2, p: Math.random() * 6 }));
    const start = performance.now();
    setPhase("racing");
    sfx.gun();
    let lastStep = 0;
    const tick = (now: number) => {
      const k = Math.min(1, (now - start) / RACE_MS);
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const next = {} as Record<TurtleColor, number>;
      TURTLES.forEach((t, i) => {
        const target = data.raceProgress[t.id];
        const wobble = Math.sin(k * Math.PI * pace[i].f + pace[i].p) * pace[i].a * Math.sin(k * Math.PI);
        next[t.id] = Math.max(0, Math.min(100, target * ease + wobble));
      });
      setPositions(next);
      if (now - lastStep > 260) { lastStep = now; sfx.drop(Math.floor(Math.random() * 3)); }
      if (k < 1) { rafRef.current = requestAnimationFrame(tick); return; }
      setPhase("done");
      onBalanceChange(data.newBalance);
      queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
      setHistory((h) => [{ label: TURTLES.find((x) => x.id === data.winner)!.name, tone: data.isWin ? "win" : "lose" } as Chip, ...h].slice(0, 15));
      if (data.isWin) { sfx.bigWin(); hapticFeedback("heavy"); setWin({ id: Date.now(), amount: data.payout, mult: MULTIPLIER }); } else { sfx.lose(); hapticFeedback("rigid"); }
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const start = async () => {
    if (busy) return;
    if (bet > balance) { toast({ title: "Недостаточно звёзд", variant: "destructive" }); return; }
    if (bet < gameConfig.minBet || bet > gameConfig.maxBet) {
      toast({ title: `Ставка от ${formatStars(gameConfig.minBet)} до ${formatStars(gameConfig.maxBet)} ★`, variant: "destructive" });
      return;
    }
    hapticFeedback("medium");
    sfx.chips();
    setResult(null);
    setWin(null);
    setPositions({ red: 0, blue: 0, yellow: 0 });
    let data: RaceResult;
    try {
      const res = await apiRequest("POST", "/api/games/turtle/race", { currency: "stars", amount: bet, selectedTurtle: selected });
      data = await res.json();
    } catch (error) {
      toast({ title: "Забег не начался", description: apiErrorText(error), variant: "destructive" });
      return;
    }
    setResult(data);
    setPhase("countdown");
    for (let i = 3; i >= 1; i--) {
      setCount(i);
      sfx.tick();
      await new Promise((r) => setTimeout(r, 600));
    }
    runRace(data);
  };

  const leader = (Object.entries(positions) as [TurtleColor, number][]).sort((a, b) => b[1] - a[1])[0]?.[0];

  const dock = (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Выберите черепаху">
        {TURTLES.map((t) => {
          const on = selected === t.id;
          return (
            <button
              key={t.id}
              role="radio"
              aria-checked={on}
              disabled={busy}
              onClick={() => { sfx.click(); hapticFeedback("light"); setSelected(t.id); }}
              className={`relative rounded-2xl pt-1 pb-1.5 flex flex-col items-center transition-all ${on ? "-translate-y-0.5" : ""}`}
              style={{ background: on ? `linear-gradient(180deg, ${t.shell}55, #2a1c4c)` : "#2a1c4c", boxShadow: on ? `inset 0 0 0 2px ${t.shell}` : undefined }}
              data-testid={`button-turtle-${t.id}`}
            >
              <svg viewBox="-60 -40 135 80" className="w-16 h-9"><TurtleArt shell={t.shell} dark={t.dark} /></svg>
              <span className="text-xs font-bold text-white">{t.name}</span>
            </button>
          );
        })}
      </div>
      <StakeRow value={bet} onChange={setBet} min={gameConfig.minBet} max={Math.min(gameConfig.maxBet, Math.max(gameConfig.minBet, balance))} disabled={busy} />
      <button disabled={busy || bet > balance} onClick={() => void start()} className="gs-cta" data-testid="button-play-again">
        {busy ? "Забег идёт…" : bet > balance ? "Недостаточно звёзд" : <>Старт · {formatStars(bet)}<StarIcon className="w-5 h-5 [&_path]:fill-[#3a1c02]" /></>}
      </button>
    </div>
  );

  return (
    <GameShell
      title="Черепашьи бега"
      game="turtle"
      balance={balance}
      onBack={onBack}
      testId="page-turtle-game"
      scene="linear-gradient(180deg, #37c3ff 0%, #9ff0ff 34%, #2f9a52 34.2%, #1f6d3a 100%)"
      dock={dock}
    >
      {/* stands */}
      <div className="absolute inset-x-0 top-0 h-[34%] overflow-hidden pointer-events-none" aria-hidden="true">
        <div className="absolute left-[10%] top-11 w-14 h-5 rounded-full bg-white/70" /><div className="absolute right-[12%] top-14 w-20 h-6 rounded-full bg-white/60" />
        <div className="absolute inset-x-0 bottom-0 h-12" style={{ background: "repeating-linear-gradient(90deg,#7b3fe4 0 24px,#ff4f81 24px 48px,#ffce6b 48px 72px)", clipPath: "polygon(0 40%, 100% 0, 100% 100%, 0 100%)" }} />
      </div>
      <div className="relative z-10 [&_span.text-xs]:text-[#0b3b5c] [&_span.text-xs]:font-semibold"><HistoryStrip items={history} empty={`Выберите черепаху · победа ×${MULTIPLIER}`} /></div>

      {/* Track */}
      <div className="relative mx-3 mb-3 mt-auto rounded-[22px] overflow-hidden flex-1 min-h-[220px] max-h-[360px]" style={{ background: "#c58a4a", boxShadow: "inset 0 0 0 4px #8a5a2b, 0 10px 24px rgba(0,0,0,.35)" }}>
        <div className="absolute inset-y-0 left-[9%] w-1.5 bg-white/80" />
        <div className="absolute inset-y-0 right-[5%] w-5" style={{ background: "repeating-conic-gradient(#fff 0 25%, #1b1030 0 50%) 0 0/10px 10px" }} />
        <div className="absolute inset-0 flex flex-col justify-around py-2">
          {TURTLES.map((t, i) => {
            const pos = positions[t.id];
            const isWinner = phase === "done" && result?.winner === t.id;
            return (
              <div key={t.id} className="relative h-[30%] mx-1.5 rounded-xl" style={{ background: i % 2 ? "#d39a58" : "#cb914f", boxShadow: "inset 0 2px 0 rgba(255,255,255,.18), inset 0 -2px 0 rgba(0,0,0,.12)" }}>
                {selected === t.id && <div className="absolute inset-0 rounded-xl ring-2 ring-[#ffce6b]" />}
                <span className="absolute left-2 top-1 text-[10px] font-display font-bold text-black/35">{i + 1}</span>
                <div className="absolute top-1/2" style={{ left: `calc(${3 + pos * 0.78}%)`, transform: "translateY(-50%)" }}>
                  {phase === "racing" && <Dust />}
                  <motion.div animate={isWinner ? { y: [0, -10, 0], rotate: [0, -8, 8, 0] } : phase === "racing" ? { y: [0, -2, 0] } : {}} transition={{ repeat: Infinity, duration: isWinner ? 0.6 : 0.3 }}>
                    <svg viewBox="-60 -40 135 80" className="w-[70px] h-[42px]"><TurtleArt shell={t.shell} dark={t.dark} num={i + 1} running={phase === "racing"} /></svg>
                  </motion.div>
                  {isWinner && <svg viewBox="0 0 40 26" className="absolute -top-4 left-1/2 -translate-x-1/2 w-7"><path d="M2 24V6l10 8 8-12 8 12 10-8v18z" fill="#ffce6b" stroke="#a8650f" strokeWidth="2" /></svg>}
                </div>
              </div>
            );
          })}
        </div>

        <AnimatePresence>
          {phase === "countdown" && (
            <motion.div key={count} className="absolute inset-0 flex items-center justify-center pointer-events-none" initial={{ scale: 2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}>
              <span className="w-24 h-24 rounded-full gold-btn flex items-center justify-center font-display text-6xl font-black">{count}</span>
            </motion.div>
          )}
          {phase === "racing" && leader && (
            <motion.div className="absolute top-2 right-9 px-2.5 py-0.5 rounded-full bg-black/55 text-white text-xs font-bold" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              Лидирует: {TURTLES.find((t) => t.id === leader)!.name}
            </motion.div>
          )}
          {phase === "done" && result && !result.isWin && (
            <motion.div className="absolute inset-x-0 bottom-3 flex justify-center pointer-events-none" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <motion.div initial={{ scale: 0.6, y: 20 }} animate={{ scale: 1, y: 0 }} className="px-5 py-2.5 rounded-2xl text-center bg-[#1c1236]/90 text-white">
                <div className="text-sm font-bold text-white/70">Победила «{TURTLES.find((t) => t.id === result.winner)!.name}»</div>
                <div className="font-display text-2xl font-black mt-1">Не повезло</div>
              </motion.div>
            </motion.div>
          )}
          {phase === "done" && result?.isWin && (
            <motion.button className="absolute bottom-2 right-2 z-50 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-black/55 text-white text-xs font-bold" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => shareGameResult("Моя черепаха пришла первой в GRAND STAKE!")}>
              <Share2 className="w-3.5 h-3.5" /> Поделиться
            </motion.button>
          )}
        </AnimatePresence>
      </div>
      <WinFx win={win} />
    </GameShell>
  );
}

function Dust() {
  return (
    <div className="absolute left-0 top-1/2 pointer-events-none">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute w-3 h-3 rounded-full bg-[#f1dcb0]"
          initial={{ x: 0, y: 0, opacity: 0.8, scale: 0.5 }}
          animate={{ x: -18 - i * 6, y: (i - 1) * 6, opacity: 0, scale: 1.4 }}
          transition={{ repeat: Infinity, duration: 0.6, delay: i * 0.2 }}
        />
      ))}
    </div>
  );
}
