import { USER_QUERY_KEY } from "@/lib/auth";
import { useState, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Minus, Plus, Share2 } from "lucide-react";
import { GameHeader } from "@/components/GameHeader";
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
const CHIPS = [50, 100, 500, 1000];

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
  const [history, setHistory] = useState<{ winner: TurtleColor; isWin: boolean }[]>([]);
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
      setHistory((h) => [{ winner: data.winner, isWin: data.isWin }, ...h.slice(0, 14)]);
      if (data.isWin) { sfx.bigWin(); hapticFeedback("heavy"); } else { sfx.lose(); hapticFeedback("rigid"); }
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

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#0f2a14]" data-testid="page-turtle-game">
      <GameHeader title="Черепашьи бега" balance={balance} onBack={onBack} gameType="turtle" schemaGameType="turtle" />

      {/* History */}
      <div className="flex gap-1.5 overflow-x-auto hide-scrollbar px-3 py-2 flex-shrink-0">
        {history.length === 0 && <span className="text-xs text-white/40">Здесь будут победители забегов</span>}
        {history.map((h, i) => {
          const t = TURTLES.find((x) => x.id === h.winner)!;
          return (
            <span key={history.length - i} className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs font-bold ${h.isWin ? "bg-emerald-500/25 text-emerald-300" : "bg-white/10 text-white/60"}`}>
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: t.shell }} />{t.name}
            </span>
          );
        })}
      </div>

      {/* Track */}
      <div className="relative mx-3 rounded-2xl overflow-hidden flex-1 min-h-[220px] border-4 border-[#2e5a1e]" style={{ background: "repeating-linear-gradient(90deg,#4f9a35 0 28px,#56a63a 28px 56px)" }}>
        <div className="absolute inset-y-0 left-[8%] w-1 bg-white/70" />
        <div className="absolute inset-y-0 right-[6%] w-4" style={{ background: "repeating-conic-gradient(#fff 0 25%, #111 0 50%) 0 0/8px 8px" }} />
        <div className="absolute inset-0 flex flex-col justify-around py-3">
          {TURTLES.map((t) => {
            const pos = positions[t.id];
            const isWinner = phase === "done" && result?.winner === t.id;
            return (
              <div key={t.id} className="relative h-[28%] mx-2 rounded-xl" style={{ background: "linear-gradient(#c69a5a,#b4884b)", boxShadow: "inset 0 3px 0 rgba(0,0,0,.15), inset 0 -3px 0 rgba(255,255,255,.12)" }}>
                {selected === t.id && <div className="absolute inset-0 rounded-xl ring-2 ring-white/70" />}
                <div className="absolute left-2 top-1 text-[10px] font-bold text-black/40">{t.name}</div>
                <div className="absolute top-1/2" style={{ left: `calc(${4 + pos * 0.8}% )`, transform: "translateY(-50%)" }}>
                  {phase === "racing" && <Dust />}
                  <motion.div animate={isWinner ? { y: [0, -10, 0], rotate: [0, -8, 8, 0] } : {}} transition={{ repeat: isWinner ? Infinity : 0, duration: 0.6 }}>
                    <TurtleSprite t={t} moving={phase === "racing"} size={52} />
                  </motion.div>
                  {isWinner && <div className="absolute -top-4 left-1/2 -translate-x-1/2 text-lg">👑</div>}
                </div>
              </div>
            );
          })}
        </div>

        <AnimatePresence>
          {phase === "countdown" && (
            <motion.div key={count} className="absolute inset-0 flex items-center justify-center pointer-events-none" initial={{ scale: 2, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.5, opacity: 0 }}>
              <span className="text-7xl font-black text-white" style={{ textShadow: "0 6px 0 #1b3a10" }}>{count}</span>
            </motion.div>
          )}
          {phase === "racing" && leader && (
            <motion.div className="absolute top-2 right-3 px-2 py-0.5 rounded-full bg-black/50 text-white text-xs font-bold" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              Лидирует: {TURTLES.find((t) => t.id === leader)!.name}
            </motion.div>
          )}
          {phase === "done" && result && (
            <motion.div className="absolute inset-0 flex items-center justify-center bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
              <motion.div initial={{ scale: 0.6, y: 20 }} animate={{ scale: 1, y: 0 }} className={`px-6 py-4 rounded-2xl text-center ${result.isWin ? "bg-gradient-to-b from-[#ffcf6b] to-[#ff9f1c] text-black" : "bg-[#2a1520]/95 text-white"}`}>
                <div className="text-sm font-bold opacity-80">Победила «{TURTLES.find((t) => t.id === result.winner)!.name}»</div>
                <div className="text-3xl font-black mt-1">{result.isWin ? `+${formatStars(result.payout)} ★` : "Не повезло"}</div>
                {result.isWin && (
                  <button className="mt-2 inline-flex items-center gap-1 text-xs font-bold underline" onClick={() => shareGameResult("Моя черепаха пришла первой!")}>
                    <Share2 className="w-3 h-3" /> Поделиться
                  </button>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Controls */}
      <div className="flex-shrink-0 mt-2 rounded-t-3xl bg-[#13261a] border-t border-white/10 px-4 pt-3 pb-5 space-y-2.5">
        <div className="text-white/70 text-sm">Выберите черепаху · выигрыш ×{MULTIPLIER}</div>
        <div className="grid grid-cols-3 gap-2">
          {TURTLES.map((t) => (
            <button
              key={t.id}
              disabled={busy}
              onClick={() => { sfx.click(); hapticFeedback("light"); setSelected(t.id); }}
              className={`rounded-xl py-1.5 flex flex-col items-center border-2 transition ${selected === t.id ? "bg-white/15" : "bg-black/30 border-transparent"}`}
              style={{ borderColor: selected === t.id ? t.shell : "transparent" }}
              data-testid={`button-turtle-${t.id}`}
            >
              <TurtleSprite t={t} moving={false} size={40} />
              <span className="text-xs font-bold text-white">{t.name}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button disabled={busy} onClick={() => { sfx.click(); setBet((v) => Math.max(gameConfig.minBet, Math.round(v / 2))); }} className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"><Minus className="w-4 h-4" /></button>
          <div className="flex-1 h-10 rounded-xl bg-black/40 flex items-center justify-center gap-1">
            <input type="number" inputMode="decimal" value={bet} disabled={busy} onChange={(e) => setBet(Math.max(0, parseFloat(e.target.value) || 0))} className="w-24 bg-transparent text-center text-white text-lg font-bold outline-none" />
            <span className="text-[#ffcf6b]">★</span>
          </div>
          <button disabled={busy} onClick={() => { sfx.click(); setBet((v) => Math.min(gameConfig.maxBet, v * 2)); }} className="w-10 h-10 rounded-xl bg-white/10 text-white flex items-center justify-center"><Plus className="w-4 h-4" /></button>
        </div>
        <div className="flex gap-1.5">
          {CHIPS.map((c) => (
            <button key={c} disabled={busy} onClick={() => { sfx.chips(); setBet(c); }} className={`flex-1 h-8 rounded-lg text-sm font-bold ${bet === c ? "bg-emerald-500 text-white" : "bg-white/10 text-white/80"}`}>{c}</button>
          ))}
        </div>

        <motion.button
          whileTap={{ scale: 0.97 }}
          disabled={busy}
          onClick={() => void start()}
          className="w-full py-3.5 rounded-2xl font-black text-white text-base bg-gradient-to-r from-[#34c759] to-[#1f9d45] disabled:opacity-60 shadow-lg"
          data-testid="button-play-again"
        >
          {busy ? "Забег идёт…" : `Старт · ${formatStars(bet)} ★`}
        </motion.button>
      </div>
    </div>
  );
}

function TurtleSprite({ t, moving, size }: { t: (typeof TURTLES)[number]; moving: boolean; size: number }) {
  const leg = (x: number, y: number, delay: number) => (
    <motion.ellipse
      cx={x} cy={y} rx="5" ry="3.5" fill={t.skin} stroke="#3f7a35" strokeWidth="1"
      animate={moving ? { cx: [x - 2, x + 2, x - 2] } : {}}
      transition={{ repeat: Infinity, duration: 0.3, delay }}
    />
  );
  return (
    <motion.svg width={size} height={size * 0.7} viewBox="0 0 60 42" animate={moving ? { y: [0, -1.5, 0] } : {}} transition={{ repeat: Infinity, duration: 0.3 }}>
      {leg(16, 9, 0)}{leg(38, 9, 0.15)}{leg(16, 33, 0.15)}{leg(38, 33, 0)}
      <path d="M8 21 L2 19 L3 23Z" fill={t.skin} />
      <ellipse cx="51" cy="21" rx="8" ry="6.5" fill={t.skin} stroke="#3f7a35" strokeWidth="1" />
      <circle cx="54" cy="18.5" r="1.8" fill="#111" />
      <circle cx="54.6" cy="17.9" r="0.6" fill="#fff" />
      <ellipse cx="27" cy="21" rx="20" ry="15" fill={t.dark} />
      <ellipse cx="27" cy="20" rx="18" ry="13" fill={t.shell} />
      <path d="M27 9 L34 15 L31 25 L23 25 L20 15Z" fill={t.dark} opacity=".45" />
      <path d="M12 17 L20 15 M34 15 L42 17 M23 25 L17 30 M31 25 L37 30" stroke={t.dark} strokeWidth="1.5" opacity=".5" />
      <ellipse cx="21" cy="13" rx="5" ry="2.5" fill="#fff" opacity=".35" />
    </motion.svg>
  );
}

function Dust() {
  return (
    <div className="absolute -left-3 top-1/2 pointer-events-none">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="absolute w-3 h-3 rounded-full bg-[#e8d3a8]"
          initial={{ x: 0, y: 0, opacity: 0.8, scale: 0.5 }}
          animate={{ x: -18 - i * 6, y: (i - 1) * 6, opacity: 0, scale: 1.4 }}
          transition={{ repeat: Infinity, duration: 0.6, delay: i * 0.2 }}
        />
      ))}
    </div>
  );
}
