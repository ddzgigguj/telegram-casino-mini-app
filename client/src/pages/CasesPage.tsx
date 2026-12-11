import { CoinBurst } from "@/components/gs/WinFx";
import { sfx } from "@/lib/sfx";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { motion, AnimatePresence, useAnimationControls } from "framer-motion";
import { ArrowLeft, Package, X } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useTelegram } from "@/components/TelegramProvider";
import { useToast } from "@/hooks/use-toast";
import { formatStars } from "@/lib/stars";
import { refreshWallet, apiErrorText, type CaseSummary, type CaseDetails, type CaseDrop, type InventoryItem } from "@/lib/gifts";
import { GiftImage, Stars, StarIcon } from "@/components/shell/StarIcon";
import { QuickSpinButton } from "@/components/gs/QuickSpinButton";
import { useQuickSpin } from "@/lib/quickSpin";

const CELL = 96; // px, reel cell width incl. gap
const WIN_INDEX = 42;
const REEL_LENGTH = 50;

interface OpenResult {
  results: { drop: Omit<CaseDrop, "chance">; item: InventoryItem | null }[];
  drop: Omit<CaseDrop, "chance">;
  item: InventoryItem | null;
  newBalance: number;
}

export function CasesPage({ onOpenWallet }: { onOpenWallet: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const { data: cases = [], isLoading } = useQuery<CaseSummary[]>({ queryKey: ["/api/cases"], staleTime: 30_000 });

  if (openId) return <CaseView caseId={openId} onBack={() => setOpenId(null)} onOpenWallet={onOpenWallet} />;

  // Sections in the admin's order; cases without a category go last
  const groups: { key: string; name: string | null; list: CaseSummary[] }[] = [];
  for (const c of cases) {
    const key = c.category?.id ?? "none";
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, name: c.category?.name ?? null, list: [] }));
    g.list.push(c);
  }
  const order = (key: string) => cases.find((c) => (c.category?.id ?? "none") === key)?.category?.sortOrder ?? Number.MAX_SAFE_INTEGER;
  groups.sort((a, b) => order(a.key) - order(b.key));
  const titled = groups.some((g) => g.name);

  return (
    <div className="px-3 pt-3 pb-28" data-testid="page-cases">
      <h1 className="text-xl font-black mb-3">Кейсы</h1>
      {isLoading ? (
        <div className="grid grid-cols-2 gap-2.5">{[0, 1, 2, 3].map((i) => <div key={i} className="panel h-44 animate-pulse" />)}</div>
      ) : cases.length === 0 ? (
        <div className="panel p-8 text-center text-muted-foreground text-sm">
          <Package className="w-10 h-10 mx-auto mb-2 opacity-50" />
          Кейсы скоро появятся
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => (
            <section key={g.key} data-testid={`case-category-${g.key}`}>
              {titled && (
                <div className="flex items-center gap-2 mb-2">
                  <span className="w-1 h-4 rounded-full bg-[#ffce6b]" />
                  <h2 className="font-display text-base font-extrabold">{g.name ?? "Другие"}</h2>
                  <span className="text-[11px] text-muted-foreground">{g.list.length}</span>
                </div>
              )}
              <div className="grid grid-cols-2 gap-2.5">
                {g.list.map((c) => (
                  <motion.button
                    key={c.id}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => setOpenId(c.id)}
                    className="panel relative overflow-hidden p-3 flex flex-col items-center text-center"
                    data-testid={`case-${c.id}`}
                  >
                    <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,hsl(250_70%_45%/0.35),transparent_65%)]" />
                    <div className="relative h-24 w-full flex items-center justify-center">
                      {c.imageUrl ? (
                        <img src={c.imageUrl} alt={c.name} className="h-24 object-contain" />
                      ) : (
                        <div className="flex -space-x-5">
                          {c.topDrops.slice(0, 3).map((d) => <GiftImage key={d.id} src={d.imageUrl} alt={d.name} className="w-14 h-14" />)}
                        </div>
                      )}
                    </div>
                    <div className="relative font-bold mt-2 truncate w-full">{c.name}</div>
                    <div className="relative mt-1.5 px-3 py-1 rounded-lg gold-btn text-sm font-bold flex items-center gap-1">
                      {formatStars(c.price)} <StarIcon className="w-3.5 h-3.5 [&_path]:fill-[#3a1c02]" />
                    </div>
                  </motion.button>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

type Drop = Omit<CaseDrop, "chance">;
interface ReelHandle { spin: (items: Drop[], duration: number) => Promise<void> }

/** One horizontal reel; spin() scrolls it so items[WIN_INDEX] stops under the marker. */
const Reel = forwardRef<ReelHandle, { idle: Drop[]; price: number; compact: boolean }>(function Reel({ idle, price, compact }, ref) {
  const [items, setItems] = useState<Drop[]>([]);
  const controls = useAnimationControls();
  const box = useRef<HTMLDivElement>(null);
  const cell = compact ? 76 : CELL;
  useImperativeHandle(ref, () => ({
    spin: async (next, duration) => {
      setItems(next);
      await controls.set({ x: 0 });
      const width = box.current?.clientWidth ?? 320;
      const jitter = (Math.random() - 0.5) * (cell * 0.6);
      await controls.start({
        x: -(WIN_INDEX * cell - width / 2 + cell / 2) + jitter,
        transition: { duration, ease: [0.1, 0.75, 0.15, 1] },
      });
    },
  }), [controls, cell]);
  const shown = items.length ? items : idle;
  return (
    <div className={`relative overflow-hidden ${compact ? "py-1.5" : "py-4"}`}>
      <div className="absolute left-1/2 top-0 bottom-0 w-[3px] -translate-x-1/2 bg-[#ffce6b] z-10 shadow-[0_0_14px_#ffce6b]" />
      <div className="absolute left-1/2 top-0 -translate-x-1/2 z-10 w-0 h-0 border-l-[7px] border-r-[7px] border-t-[10px] border-l-transparent border-r-transparent border-t-[#ffce6b]" />
      <div className="absolute left-1/2 bottom-0 -translate-x-1/2 z-10 w-0 h-0 border-l-[7px] border-r-[7px] border-b-[10px] border-l-transparent border-r-transparent border-b-[#ffce6b]" />
      <div className="absolute inset-y-0 left-0 w-12 z-[5] pointer-events-none" style={{ background: "linear-gradient(90deg,#1c1236,transparent)" }} />
      <div className="absolute inset-y-0 right-0 w-12 z-[5] pointer-events-none" style={{ background: "linear-gradient(270deg,#1c1236,transparent)" }} />
      <div ref={box} className="overflow-hidden">
        <motion.div className="flex gap-2" animate={controls} style={{ width: shown.length * cell }}>
          {shown.map((d, i) => d && (
            <div key={i} className="flex-shrink-0 rounded-xl flex flex-col items-center justify-center py-1.5" style={{ width: cell - 8, height: compact ? 84 : 110, ...rarityStyle(d.value, price) }}>
              {d.kind === "stars" ? <StarIcon className={compact ? "w-9 h-9" : "w-12 h-12"} /> : <GiftImage src={d.imageUrl} alt={d.name} className={compact ? "w-10 h-10" : "w-14 h-14"} />}
              <span className="text-[10px] truncate w-full text-center px-1 mt-0.5">{d.kind === "stars" ? "Звёзды" : d.name}</span>
              <Stars value={d.value} className="text-[11px]" iconClass="w-3 h-3" />
            </div>
          ))}
        </motion.div>
      </div>
    </div>
  );
});

const COUNTS = [1, 2, 3, 4, 5];

function CaseView({ caseId, onBack, onOpenWallet }: { caseId: string; onBack: () => void; onOpenWallet: () => void }) {
  const { user, hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const { data: details } = useQuery<CaseDetails>({ queryKey: ["/api/cases", caseId] });
  const [count, setCount] = useState(1);
  const [quick, setQuick] = useQuickSpin();
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<OpenResult | null>(null);
  const reels = useRef<(ReelHandle | null)[]>([]);
  const balance = user?.starsBalance ?? 0;
  const total = (details?.price ?? 0) * count;

  const open = useMutation({
    mutationFn: async () => (await (await apiRequest("POST", `/api/cases/${caseId}/open`, { count })).json()) as OpenResult,
    onSuccess: async (data) => {
      // Decorative reels: random drops by their real chances, the server's drop placed under the marker
      const drops = details!.drops;
      const duration = quick ? 1.3 : 5;
      const ticks = quick ? [0, 0.1, 0.2, 0.32, 0.46, 0.62, 0.82, 1.05] : [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1.0, 1.25, 1.55, 1.9, 2.3, 2.8, 3.4, 4.1];
      ticks.forEach((t) => setTimeout(() => sfx.tick(), t * 1000));
      await Promise.all(data.results.map((r, i) => {
        const items: Drop[] = Array.from({ length: REEL_LENGTH }, () => pickVisual(drops));
        items[WIN_INDEX] = r.drop;
        return reels.current[i]?.spin(items, duration + (quick ? 0 : i * 0.25)) ?? Promise.resolve();
      }));
      hapticFeedback("heavy");
      sfx.chest();
      setTimeout(() => sfx.bigWin(), 250);
      setSpinning(false);
      setResult(data);
      refreshWallet();
    },
    onError: (error) => {
      setSpinning(false);
      toast({ title: "Не получилось", description: apiErrorText(error), variant: "destructive" });
    },
  });

  const sell = useMutation({
    mutationFn: async (itemIds: string[]) => {
      let sum = 0;
      for (const id of itemIds) sum += ((await (await apiRequest("POST", `/api/gifts/${id}/sell`)).json()) as { price: number }).price;
      return sum;
    },
    onSuccess: (sum) => {
      toast({ title: "Продано", description: `+${formatStars(sum)} ★` });
      setResult(null);
      refreshWallet();
    },
    onError: (error) => { refreshWallet(); toast({ title: "Ошибка", description: apiErrorText(error), variant: "destructive" }); },
  });

  const start = () => {
    if (!details || spinning) return;
    if (balance < total) {
      onOpenWallet();
      return;
    }
    hapticFeedback("medium");
    setSpinning(true);
    open.mutate();
  };

  const idle = details ? Array.from({ length: 12 }, (_, i) => details.drops[(i + count) % details.drops.length]) : [];
  const won = result ? result.results.reduce((s, r) => s + r.drop.value, 0) : 0;
  const wonItems = result ? result.results.map((r) => r.item).filter((i): i is InventoryItem => !!i) : [];
  const itemsValue = result ? result.results.filter((r) => r.item).reduce((s, r) => s + r.drop.value, 0) : 0;

  return (
    <div className="px-3 pt-3 pb-28 space-y-3" data-testid="page-case">
      <div className="flex items-center gap-2">
        <button onClick={onBack} disabled={spinning} className="w-9 h-9 rounded-lg panel-soft flex items-center justify-center"><ArrowLeft className="w-4 h-4" /></button>
        <h1 className="font-display text-lg font-extrabold truncate">{details?.name ?? "Кейс"}</h1>
      </div>

      <div className={`panel relative overflow-hidden ${count > 1 ? "py-1 space-y-0.5" : ""}`}>
        {Array.from({ length: count }, (_, i) => (
          <Reel key={`${count}-${i}`} ref={(r) => { reels.current[i] = r; }} idle={idle} price={details?.price ?? 1} compact={count > 1} />
        ))}
      </div>

      {/* How many at once */}
      <div className="flex gap-1.5" data-testid="case-count">
        {COUNTS.map((n) => (
          <button
            key={n}
            disabled={spinning}
            onClick={() => { hapticFeedback("light"); setCount(n); }}
            className={`flex-1 h-9 rounded-lg text-sm font-bold border transition ${count === n ? "gold-btn border-transparent" : "panel-soft text-foreground"}`}
            data-testid={`button-case-count-${n}`}
          >
            ×{n}
          </button>
        ))}
      </div>

      <div className="flex gap-2">
        <button onClick={start} disabled={!details || spinning} className="gs-cta" data-testid="button-open-case">
          {spinning ? "Открываем..." : balance < total ? "Пополнить баланс" : <>Открыть{count > 1 ? ` ${count} шт.` : ""} за {formatStars(total)} <StarIcon className="w-4 h-4 [&_path]:fill-[#3a1c02]" /></>}
        </button>
        <QuickSpinButton quick={quick} onChange={setQuick} disabled={spinning} />
      </div>

      {details && (
        <div className="panel p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-sm font-semibold">Содержимое кейса</span>
            <span className="text-[11px] text-muted-foreground">Возврат игроку: {details.rtp}%</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {details.drops.map((d) => (
              <div key={d.id} className="rounded-xl p-2 flex flex-col items-center" style={rarityStyle(d.value, details.price)}>
                {d.kind === "stars" ? <StarIcon className="w-12 h-12" /> : <GiftImage src={d.imageUrl} alt={d.name} className="w-12 h-12" />}
                <span className="text-[11px] truncate w-full text-center mt-1">{d.kind === "stars" ? "Звёзды" : d.name}</span>
                <Stars value={d.value} className="text-xs" iconClass="w-3 h-3" />
                <span className="text-[10px] text-muted-foreground">{formatChance(d.chance)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <AnimatePresence>
        {result && (
          <motion.div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="gs-rays" style={{ opacity: 0.35 }} />
            <CoinBurst count={won >= total ? 80 : 30} />
            <motion.div className="panel w-full max-w-sm p-5 text-center relative" initial={{ scale: 0.5, y: 40 }} animate={{ scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 18 }} data-testid="case-result">
              <button className="absolute top-3 right-3 text-muted-foreground" onClick={() => setResult(null)}><X className="w-5 h-5" /></button>
              <div className="font-display text-lg font-black gold-grad">{result.results.length > 1 ? `Ваш выигрыш ×${result.results.length}` : "Ваш выигрыш"}</div>
              {result.results.length === 1 ? (
                <>
                  {result.drop.kind === "stars" ? <StarIcon className="w-28 h-28 mx-auto my-2" /> : <GiftImage src={result.drop.imageUrl} alt={result.drop.name} className="w-32 h-32 mx-auto my-2" />}
                  <div className="font-bold">{result.drop.kind === "stars" ? "Звёзды на баланс" : result.drop.name}</div>
                </>
              ) : (
                <div className="grid grid-cols-3 gap-2 my-3">
                  {result.results.map((r, i) => (
                    <motion.div key={i} initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: i * 0.08 }}
                      className="rounded-xl p-1.5 flex flex-col items-center" style={rarityStyle(r.drop.value, details?.price ?? 1)}>
                      {r.drop.kind === "stars" ? <StarIcon className="w-10 h-10" /> : <GiftImage src={r.drop.imageUrl} alt={r.drop.name} className="w-11 h-11" />}
                      <span className="text-[10px] truncate w-full mt-0.5">{r.drop.kind === "stars" ? "Звёзды" : r.drop.name}</span>
                      <Stars value={r.drop.value} className="text-[11px]" iconClass="w-3 h-3" />
                    </motion.div>
                  ))}
                </div>
              )}
              <div className="flex items-center justify-center gap-1 text-sm text-muted-foreground">{result.results.length > 1 ? "Всего:" : ""}<Stars value={won} className="text-lg text-foreground" /></div>
              {wonItems.length > 0 ? (
                <div className="grid grid-cols-2 gap-2 mt-4">
                  <button className="h-11 rounded-xl panel-soft font-semibold" onClick={() => setResult(null)}>В предметы</button>
                  <button className="h-11 rounded-xl gold-btn font-bold" disabled={sell.isPending} onClick={() => sell.mutate(wonItems.map((i) => i.id))} data-testid="button-sell-won">
                    {wonItems.length > 1 ? "Продать все" : "Продать"} {formatStars(itemsValue)} ★
                  </button>
                </div>
              ) : (
                <button className="w-full h-11 rounded-xl gold-btn font-bold mt-4" onClick={() => setResult(null)}>Отлично</button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Cell tint by how a drop compares with the case price. */
function rarityStyle(value: number, price: number): React.CSSProperties {
  const k = value / Math.max(1, price);
  const [c, glow] = k >= 5 ? ["#ff4f81", "rgba(255,79,129,.45)"] : k >= 2 ? ["#ffce6b", "rgba(255,206,107,.4)"] : k >= 1 ? ["#8a68ff", "rgba(138,104,255,.35)"] : ["#4a3b72", "transparent"];
  return { background: `linear-gradient(180deg, #24164a 40%, ${c}33)`, boxShadow: `inset 0 -3px 0 ${c}, 0 0 14px ${glow}` };
}

function pickVisual(drops: CaseDrop[]): CaseDrop {
  let roll = Math.random();
  for (const d of drops) {
    roll -= d.chance;
    if (roll < 0) return d;
  }
  return drops[drops.length - 1];
}

function formatChance(chance: number): string {
  const pct = chance * 100;
  return pct >= 1 ? `${pct.toFixed(1)}%` : `${pct.toFixed(2)}%`;
}
