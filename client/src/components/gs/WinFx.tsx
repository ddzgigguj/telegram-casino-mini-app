import { useEffect, useRef } from "react";
import { motion, AnimatePresence, animate } from "framer-motion";
import { formatStars } from "@/lib/stars";
import { StarIcon } from "@/components/shell/StarIcon";

export interface Win { id: number; amount: number; mult?: number }

const tierOf = (m: number) => (m >= 20 ? "ГРАНД-ВЫИГРЫШ" : m >= 5 ? "Крупный выигрыш" : "Выигрыш");

/** Number that counts up to `value`. */
export function CountUp({ value, duration = 0.9, className }: { value: number; duration?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  useEffect(() => {
    const c = animate(from.current, value, {
      duration, ease: "easeOut",
      onUpdate: (v) => { if (ref.current) ref.current.textContent = formatStars(Number.isInteger(value) ? Math.round(v) : Math.round(v * 100) / 100); },
    });
    from.current = value;
    return () => c.stop();
  }, [value, duration]);
  return <span ref={ref} className={`tabular-nums ${className ?? ""}`}>{formatStars(value)}</span>;
}

function drawCoin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, spin: number) {
  const sx = Math.cos(spin);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.max(0.12, Math.abs(sx)), 1);
  ctx.fillStyle = sx > 0 ? "#f3b43c" : "#c97d1c";
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffe6a3";
  ctx.beginPath(); ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#d9892a";
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * 0.24 : r * 0.55;
    ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  ctx.fill();
  ctx.restore();
}

/** Coin fountain on a canvas. Runs once on mount. */
export function CoinBurst({ count = 46 }: { count?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = ref.current!, ctx = el.getContext("2d")!;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = el.clientWidth, h = el.clientHeight;
    el.width = w * dpr; el.height = h * dpr; ctx.scale(dpr, dpr);
    const coins = Array.from({ length: count }, (_, i) => ({
      x: w / 2, y: h * 0.55, vx: (Math.random() - 0.5) * w * 1.5, vy: -h * (0.5 + Math.random() * 0.75),
      r: 5 + Math.random() * 8, s: Math.random() * 6, vs: 5 + Math.random() * 9, delay: i * 0.006,
    }));
    const t0 = performance.now(); let last = t0, raf = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000), age = (now - t0) / 1000; last = now;
      ctx.clearRect(0, 0, w, h);
      for (const c of coins) {
        if (age < c.delay) continue;
        c.vy += h * 1.9 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.s += c.vs * dt;
        if (c.y < h + 20) drawCoin(ctx, c.x, c.y, c.r, c.s);
      }
      if (age < 2.6) raf = requestAnimationFrame(loop); else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [count]);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full pointer-events-none" />;
}

/** Celebration over a game scene. It never blocks input: the parent clears `win` on the next round. */
export function WinFx({ win }: { win: Win | null }) {
  const mult = win?.mult ?? 1;
  const big = mult >= 5;
  return (
    <AnimatePresence>
      {win && win.amount > 0 && (
        <motion.div key={win.id} className="absolute inset-0 z-40 pointer-events-none overflow-hidden flex items-center justify-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0" style={{ background: "radial-gradient(60% 45% at 50% 50%, rgba(8,4,20,.82), transparent)" }} />
          <div className="gs-rays" style={{ opacity: big ? 0.5 : 0.25 }} />
          <CoinBurst count={big ? 90 : 38} />
          <motion.div className="relative text-center px-6" initial={{ scale: 0.3, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.8, opacity: 0 }} transition={{ type: "spring", stiffness: 320, damping: 17 }}>
            <div className="font-display font-bold text-white text-[15px]">{tierOf(mult)}</div>
            <div className={`font-display font-black gold-grad inline-flex items-center gap-2 ${big ? "text-5xl" : "text-4xl"}`} data-testid="win-amount">
              +<CountUp value={win.amount} /><StarIcon className={big ? "w-10 h-10" : "w-8 h-8"} />
            </div>
            {mult > 1 && <div className="mt-1"><span className="inline-block px-3 py-0.5 rounded-full bg-[#3df0a2] text-[#05331f] font-display font-bold text-sm">×{mult.toFixed(2)}</span></div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
