import { CoinBurst } from "@/components/gs/WinFx";
import { sfx } from "@/lib/sfx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { motion, AnimatePresence, animate, useMotionValue, useTransform } from "framer-motion";
import { ArrowRight, Check, Sparkles, X } from "lucide-react";
import { upgradeChance, UPGRADE_MIN_CHANCE, DEFAULT_UPGRADE_CONFIG } from "@shared/schema";
import { apiRequest } from "@/lib/queryClient";
import { useTelegram } from "@/components/TelegramProvider";
import { useToast } from "@/hooks/use-toast";
import { formatStars } from "@/lib/stars";
import { useInventory, useGiftCollections, useGiftInfo, refreshWallet, apiErrorText, type InventoryItem, type GiftCollectionView } from "@/lib/gifts";
import { GiftImage, Stars, StarIcon } from "@/components/shell/StarIcon";
import { QuickSpinButton } from "@/components/gs/QuickSpinButton";
import { useQuickSpin } from "@/lib/quickSpin";

interface UpgradeResult {
  win: boolean;
  chance: number;
  roll: number;
  stakeValue: number;
  target: GiftCollectionView;
  item: InventoryItem | null;
  newBalance: number;
}

const MULTIPLIERS = [1.5, 2, 3, 5, 10];
const RING = 112; // radius of the chance ring
const CIRC = 2 * Math.PI * RING;

export function UpgradePage({ onOpenWallet }: { onOpenWallet: () => void }) {
  const { user, hapticFeedback } = useTelegram();
  const { toast } = useToast();
  const { data: inventory = [] } = useInventory();
  const { data: collections = [] } = useGiftCollections();
  const { data: info, refetch: refetchInfo } = useGiftInfo();
  const config = info?.upgrade ?? DEFAULT_UPGRADE_CONFIG;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [starsStake, setStarsStake] = useState(0);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<UpgradeResult | null>(null);
  const [quick, setQuick] = useQuickSpin();
  const balance = user?.starsBalance ?? 0;

  const usable = inventory.filter((i) => i.status === "available" && i.priced);
  const selected = usable.filter((i) => selectedIds.includes(i.id));
  const stakeValue = Math.round((selected.reduce((s, i) => s + i.value, 0) + starsStake) * 100) / 100;
  const targets = useMemo(() => collections.filter((c) => c.value > stakeValue), [collections, stakeValue]);
  const target = collections.find((c) => c.id === targetId && c.value > stakeValue) ?? null;
  const chance = target ? upgradeChance(stakeValue, target.value, config) : 0;

  // Slider: picks the chance; the Stars added from the balance make up the difference
  const giftsValue = stakeValue - starsStake;
  const starsFor = (c: number) => (target ? Math.max(0, Math.ceil((c * target.value) / config.rtp - giftsValue)) : 0);
  const sliderMin = target ? Math.max(UPGRADE_MIN_CHANCE, upgradeChance(giftsValue, target.value, config)) : 0;
  const sliderMax = target ? Math.max(sliderMin, Math.min(config.maxChance, upgradeChance(giftsValue + balance, target.value, config))) : 0;
  const sliderOn = !!target && sliderMax - sliderMin > 0.0005;
  const setChance = (c: number) => {
    const clamped = Math.min(sliderMax, Math.max(sliderMin, c));
    setStarsStake(Math.min(Math.floor(balance), clamped <= upgradeChance(giftsValue, target!.value, config) ? 0 : starsFor(clamped)));
  };

  // Keep a valid target when the stake changes
  useEffect(() => {
    if (!target && targets.length > 0 && stakeValue > 0) setTargetId(pickByMultiplier(targets, stakeValue, 2)?.id ?? null);
  }, [target, targets, stakeValue]);

  // Pointer rotation (degrees); 0 = top, clockwise like the arc
  const rotation = useMotionValue(0);
  const pointerTransform = useTransform(rotation, (r) => `rotate(${r}deg)`);
  const lastRotation = useRef(0);

  const upgrade = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/upgrade", { giftIds: selectedIds, stars: starsStake, targetCollectionId: target!.id, rtp: config.rtp });
      return (await res.json()) as UpgradeResult;
    },
    onSuccess: async (data) => {
      hapticFeedback("medium");
      sfx.launch();
      // The pointer stops exactly at the server roll: inside the gold arc means a win
      const base = Math.ceil(lastRotation.current / 360) * 360;
      const to = base + 360 * (quick ? 2 : 5) + data.roll * 360;
      lastRotation.current = to;
      await animate(rotation, to, { duration: quick ? 1.1 : 4, ease: [0.12, 0.8, 0.18, 1] });
      hapticFeedback(data.win ? "heavy" : "rigid");
      if (data.win) sfx.bigWin(); else sfx.explosion();
      setSpinning(false);
      setResult(data);
      setSelectedIds([]);
      setStarsStake(0);
      refreshWallet();
    },
    onError: (error) => {
      setSpinning(false);
      void refetchInfo(); // the admin may have changed the odds: show the current chance
      toast({ title: "Не получилось", description: apiErrorText(error), variant: "destructive" });
    },
  });

  const canUpgrade = !!target && stakeValue >= 1 && chance >= UPGRADE_MIN_CHANCE && starsStake <= balance && !spinning;

  const start = () => {
    if (!canUpgrade) return;
    hapticFeedback("heavy");
    setSpinning(true);
    upgrade.mutate();
  };

  const toggleItem = (id: string) => {
    if (spinning) return;
    hapticFeedback("light");
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : ids.length >= 6 ? ids : [...ids, id]));
  };

  const sell = useMutation({
    mutationFn: async (itemId: string) => (await apiRequest("POST", `/api/gifts/${itemId}/sell`)).json(),
    onSuccess: (data: { price: number }) => {
      toast({ title: "Продано", description: `+${formatStars(data.price)} ★` });
      setResult(null);
      refreshWallet();
    },
    onError: (error) => toast({ title: "Ошибка", description: apiErrorText(error), variant: "destructive" }),
  });

  return (
    <div className="px-3 pt-3 pb-28 space-y-3" data-testid="page-upgrade">
      {/* Ring */}
      <div className="panel relative overflow-hidden px-3 pt-4 pb-3">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,hsl(262_70%_45%/0.45),transparent_62%)] pointer-events-none" />
        {spinning && <div className="gs-rays" style={{ opacity: 0.18 }} />}
        <div className="relative mx-auto" style={{ width: 260, height: 260 }}>
          <svg viewBox="0 0 260 260" className="absolute inset-0">
            <circle cx="130" cy="130" r={RING + 14} fill="none" stroke="rgba(255,255,255,.06)" strokeWidth="2" />
            {Array.from({ length: 60 }, (_, i) => (
              <line key={i} x1="130" y1={130 - RING - 11} x2="130" y2={130 - RING - (i % 5 ? 8 : 4)} stroke={i % 5 ? "rgba(255,255,255,.18)" : "rgba(255,206,107,.6)"} strokeWidth={i % 5 ? 1 : 2} transform={`rotate(${i * 6} 130 130)`} />
            ))}
            <circle cx="130" cy="130" r={RING} fill="none" stroke="#2a1c4c" strokeWidth="14" />
            <motion.circle
              cx="130" cy="130" r={RING} fill="none" stroke="url(#upgrade-arc)" strokeWidth="14" strokeLinecap="round"
              transform="rotate(-90 130 130)"
              strokeDasharray={CIRC}
              animate={{ strokeDashoffset: CIRC * (1 - Math.max(chance, 0.0001)) }}
              transition={{ type: "spring", stiffness: 120, damping: 20 }}
            />
            <defs>
              <linearGradient id="upgrade-arc" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#ffd75e" />
                <stop offset="1" stopColor="#f0a419" />
              </linearGradient>
            </defs>
          </svg>
          {/* Pointer */}
          <motion.div className="absolute inset-0" style={{ transform: pointerTransform }}>
            <div className="absolute left-1/2 -translate-x-1/2" style={{ top: 4 }}>
              <div className="w-0 h-0 border-l-[9px] border-r-[9px] border-t-[16px] border-l-transparent border-r-transparent border-t-[#ffce6b] drop-shadow-[0_0_8px_rgba(255,206,107,0.9)]" />
            </div>
          </motion.div>
          {/* Center */}
          <div className="absolute inset-[38px] rounded-full bg-[radial-gradient(circle,#3a2470,#140b2a)] border border-white/10 shadow-[inset_0_0_30px_rgba(0,0,0,.6)] flex flex-col items-center justify-center text-center">
            {target ? (
              <>
                <motion.div animate={spinning ? { scale: [1, 1.06, 1] } : { scale: 1 }} transition={{ repeat: spinning ? Infinity : 0, duration: 0.6 }}><GiftImage src={target.imageUrl} alt={target.name} className="w-24 h-24" /></motion.div>
                <div className="text-[11px] text-muted-foreground mt-1">Шанс улучшения</div>
                <div className="font-display text-2xl font-black gold-grad tabular-nums">{(chance * 100).toFixed(2)}%</div>
              </>
            ) : (
              <div className="px-6 text-sm text-muted-foreground">Выберите ставку: предметы или звёзды</div>
            )}
          </div>
        </div>

        {/* Stake -> target */}
        <div className="relative grid grid-cols-[1fr_auto_1fr] items-stretch gap-2 mt-2">
          <div className="panel-soft p-2.5 min-h-[84px]">
            <div className="text-[11px] text-muted-foreground">Ваша ставка</div>
            <div className="flex -space-x-3 my-1 h-9">
              {selected.slice(0, 4).map((i) => <GiftImage key={i.id} src={i.imageUrl} alt={i.name} className="w-9 h-9" />)}
              {starsStake > 0 && <div className="w-9 h-9 rounded-full panel-soft flex items-center justify-center"><StarIcon className="w-5 h-5" /></div>}
            </div>
            <Stars value={stakeValue} className="text-sm" />
          </div>
          <div className="flex items-center"><ArrowRight className="w-5 h-5 text-primary" /></div>
          <div className="panel-soft p-2.5 min-h-[84px]">
            <div className="text-[11px] text-muted-foreground">Хочу получить</div>
            <div className="text-sm font-semibold truncate my-1 h-9 flex items-center">{target?.name ?? "—"}</div>
            {target ? <Stars value={target.value} className="text-sm" /> : <span className="text-sm text-muted-foreground">—</span>}
          </div>
        </div>

        {/* Chance slider */}
        <div className="relative mt-3 panel-soft px-3 py-2.5" data-testid="upgrade-slider">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="text-muted-foreground">Шанс <b className="text-foreground tabular-nums">{(chance * 100).toFixed(1)}%</b></span>
            <span className="text-muted-foreground">Коэффициент <b className="gold-text tabular-nums">×{target && stakeValue > 0 ? (target.value / stakeValue).toFixed(2) : "—"}</b></span>
          </div>
          <input
            type="range"
            min={sliderMin * 1000}
            max={sliderMax * 1000}
            step={1}
            value={Math.min(sliderMax, Math.max(sliderMin, chance)) * 1000}
            disabled={!sliderOn || spinning}
            onChange={(e) => setChance(Number(e.target.value) / 1000)}
            className="gs-range w-full"
            style={{ background: `linear-gradient(90deg,#f0a419,#ffd75e) 0 / ${sliderMax > sliderMin ? ((Math.min(sliderMax, Math.max(sliderMin, chance)) - sliderMin) / (sliderMax - sliderMin)) * 100 : 0}% 100% no-repeat, #2a1c4c` }}
            data-testid="input-upgrade-slider"
          />
          <div className="text-[10px] text-muted-foreground mt-1">
            {!target ? "Выберите цель" : !sliderOn ? (balance < 1 ? "Пополните баланс, чтобы двигать шанс" : "Шанс уже максимальный") : starsStake > 0 ? <>Добавлено с баланса: <b className="text-foreground">{formatStars(starsStake)} ★</b></> : "Двигайте ползунок — звёзды с баланса добавятся к ставке"}
          </div>
        </div>

        {/* Multiplier shortcuts */}
        <div className="relative flex gap-1.5 mt-3 overflow-x-auto no-scrollbar">
          {MULTIPLIERS.map((m) => {
            const c = stakeValue > 0 ? pickByMultiplier(targets, stakeValue, m) : null;
            const on = !!c && c.id === target?.id;
            return (
              <button
                key={m}
                disabled={!c || spinning}
                onClick={() => { hapticFeedback("light"); setTargetId(c!.id); }}
                className={`flex-1 min-w-[56px] rounded-lg py-1.5 text-sm font-bold border transition ${on ? "gold-btn border-transparent" : "panel-soft text-foreground disabled:opacity-40"}`}
              >
                ×{m}
              </button>
            );
          })}
        </div>

        <div className="relative flex gap-2 mt-3">
          <button
            onClick={start}
            disabled={!canUpgrade}
            className="gs-cta"
            data-testid="button-upgrade"
          >
            <Sparkles className="w-5 h-5" />
            {spinning ? "Улучшаем..." : "Улучшить"}
          </button>
          <QuickSpinButton quick={quick} onChange={setQuick} disabled={spinning} />
        </div>
        <p className="relative text-[10px] text-muted-foreground text-center mt-2">
          Шанс = ставка ÷ цена цели × {config.rtp.toFixed(2)} (RTP {Math.round(config.rtp * 1000) / 10}%), не выше {Math.round(config.maxChance * 100)}%. Результат определяет сервер; стрелка останавливается на выпавшем числе.
        </p>
      </div>

      {/* Stars stake */}
      <div className="panel p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-semibold">Добавить с баланса</span>
          <button onClick={onOpenWallet} className="text-xs text-primary">Пополнить</button>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex-1 flex items-center gap-2 panel-soft px-3 h-10">
            <StarIcon className="w-4 h-4" />
            <input
              type="number"
              inputMode="decimal"
              min={0}
              value={starsStake || ""}
              placeholder="0"
              disabled={spinning}
              onChange={(e) => setStarsStake(Math.max(0, Math.min(balance, Math.floor(Number(e.target.value) || 0))))}
              className="w-full bg-transparent outline-none font-semibold tabular-nums"
              data-testid="input-upgrade-stars"
            />
          </div>
          {[0.1, 0.25, 0.5, 1].map((p) => (
            <button
              key={p}
              disabled={spinning}
              onClick={() => setStarsStake(Math.floor(balance * p))}
              className="h-10 px-2.5 rounded-lg panel-soft text-xs font-semibold"
            >
              {p === 1 ? "MAX" : `${p * 100}%`}
            </button>
          ))}
        </div>
      </div>

      {/* My items */}
      <div className="panel p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-semibold">Мои предметы</span>
          <span className="text-xs text-muted-foreground">выбрано {selected.length}/6</span>
        </div>
        {usable.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3 text-center">Нет предметов. Отправьте NFT-подарок в разделе «Пополнить» или откройте кейс.</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {usable.map((i) => {
              const on = selectedIds.includes(i.id);
              return (
                <button
                  key={i.id}
                  onClick={() => toggleItem(i.id)}
                  className={`relative rounded-xl p-2 flex flex-col items-center border transition ${on ? "border-primary bg-primary/10" : "border-border bg-card/60"}`}
                >
                  {on && <Check className="absolute top-1 right-1 w-4 h-4 text-primary" />}
                  <GiftImage src={i.imageUrl} alt={i.name} className="w-14 h-14" />
                  <span className="text-[11px] truncate w-full text-center mt-1">{i.name}</span>
                  <Stars value={i.value} className="text-xs" iconClass="w-3 h-3" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Targets */}
      <div className="panel p-3">
        <div className="text-sm font-semibold mb-2">Выберите цель</div>
        {targets.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3 text-center">{collections.length === 0 ? "Подарки ещё не добавлены администратором." : "Нет подарков дороже вашей ставки."}</p>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {targets.map((c) => {
              const on = c.id === target?.id;
              return (
                <button
                  key={c.id}
                  disabled={spinning}
                  onClick={() => { hapticFeedback("light"); setTargetId(c.id); }}
                  className={`relative rounded-xl p-2 flex flex-col items-center border transition ${on ? "border-primary bg-primary/10" : "border-border bg-card/60"}`}
                >
                  {stakeValue > 0 && (
                    <span className="absolute top-1 left-1 text-[10px] font-bold px-1 rounded bg-[#ffce6b]/20 text-[#ffdb85]">
                      ×{(c.value / stakeValue).toFixed(1)}
                    </span>
                  )}
                  <GiftImage src={c.imageUrl} alt={c.name} className="w-14 h-14" />
                  <span className="text-[11px] truncate w-full text-center mt-1">{c.name}</span>
                  <Stars value={c.value} className="text-xs" iconClass="w-3 h-3" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      <AnimatePresence>
        {result && (
          <motion.div className="fixed inset-0 z-[60] bg-black/70 backdrop-blur-sm flex items-center justify-center p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            {result.win && <div className="gs-rays" style={{ opacity: 0.4 }} />}
            {result.win && <CoinBurst count={70} />}
            <motion.div className="panel w-full max-w-sm p-5 text-center relative" initial={{ scale: 0.6, y: 30 }} animate={{ scale: 1, y: 0 }} transition={{ type: "spring", stiffness: 300, damping: 18 }}>
              <button className="absolute top-3 right-3 text-muted-foreground" onClick={() => setResult(null)}><X className="w-5 h-5" /></button>
              {result.win ? (
                <>
                  <div className="text-sm gold-text font-bold">×{(result.target.value / result.stakeValue).toFixed(2)}</div>
                  <div className="font-display text-2xl font-black mb-2 gold-grad">Улучшено!</div>
                  <GiftImage src={result.target.imageUrl} alt={result.target.name} className="w-32 h-32 mx-auto" />
                  <div className="font-semibold mt-2">{result.target.name}</div>
                  <Stars value={result.target.value} className="text-base" />
                  <div className="grid grid-cols-2 gap-2 mt-4">
                    <button className="h-11 rounded-xl panel-soft font-semibold" onClick={() => setResult(null)}>Оставить</button>
                    <button
                      className="h-11 rounded-xl gold-btn font-bold"
                      disabled={!result.item || sell.isPending}
                      onClick={() => result.item && sell.mutate(result.item.id)}
                    >
                      Продать {formatStars(result.target.value)} ★
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="font-display text-2xl font-black text-[#ff4f81]">Не повезло</div>
                  <p className="text-sm text-muted-foreground mt-1">Шанс был {(result.chance * 100).toFixed(2)}%. Попробуйте ещё раз.</p>
                  <button className="w-full h-11 rounded-xl gold-btn font-bold mt-4" onClick={() => setResult(null)}>Продолжить</button>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** The cheapest gift worth at least stake × multiplier (or the most expensive one below it). */
function pickByMultiplier(targets: GiftCollectionView[], stake: number, multiplier: number): GiftCollectionView | null {
  if (targets.length === 0) return null;
  const want = stake * multiplier;
  const above = targets.filter((c) => c.value >= want).sort((a, b) => a.value - b.value)[0];
  return above ?? [...targets].sort((a, b) => b.value - a.value)[0];
}
