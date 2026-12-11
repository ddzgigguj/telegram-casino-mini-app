import { formatStars } from "@/lib/stars";
import { useState, useEffect } from "react";
import { Minus, Plus } from "lucide-react";
import { StarIcon } from "@/components/shell/StarIcon";
import { sfx } from "@/lib/sfx";
import { useTelegram } from "./TelegramProvider";
import { useLanguage } from "./LanguageProvider";
import { useCurrency } from "./CurrencyProvider";

// Bet ladder in Stars (the main currency)
const BET_LADDER = [5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3500, 5000];
const QUICK = [50, 100, 500];

/** Stake row: stepper, number field and quick chips. Used by every game. */
export function StakeRow({ value, onChange, min, max, disabled }: { value: number; onChange: (v: number) => void; min: number; max: number; disabled?: boolean }) {
  const { hapticFeedback } = useTelegram();
  const [draft, setDraft] = useState<string | null>(null);
  const top = Math.max(min, Math.floor(max));
  const set = (v: number) => { hapticFeedback("light"); sfx.click(); onChange(Math.max(min, Math.min(top, Math.round(v * 100) / 100))); };
  const commit = () => {
    if (draft === null) return;
    const v = parseFloat(draft.replace(/\s/g, "").replace(",", "."));
    setDraft(null);
    if (Number.isFinite(v)) set(v);
  };
  const next = BET_LADDER.find((b) => b > value) ?? top;
  const prev = [...BET_LADDER].reverse().find((b) => b < value) ?? min;
  return (
    <div className={`space-y-2 ${disabled ? "opacity-60 pointer-events-none" : ""}`}>
      <div className="gs-field">
        <button className="gs-step" onClick={() => set(prev)} disabled={disabled || value <= min} aria-label="Меньше" data-testid="button-decrease-bet"><Minus className="w-5 h-5" /></button>
        <label className="flex-1 min-w-0 flex items-center justify-center gap-1.5">
          <input
            inputMode="decimal"
            value={draft ?? formatStars(value)}
            onFocus={(e) => { setDraft(String(value)); const el = e.target; requestAnimationFrame(() => el.select()); }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
            disabled={disabled}
            aria-label="Ставка в звёздах"
            className="w-24 bg-transparent text-center font-display font-bold text-lg text-white outline-none"
            data-testid="input-bet-amount"
          />
          <StarIcon className="w-5 h-5" />
        </label>
        <button className="gs-step" onClick={() => set(next)} disabled={disabled || value >= top} aria-label="Больше" data-testid="button-increase-bet"><Plus className="w-5 h-5" /></button>
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        <button className="gs-quick" disabled={disabled} onClick={() => set(value / 2)} data-testid="button-half-bet">½</button>
        <button className="gs-quick" disabled={disabled} onClick={() => set(value * 2)} data-testid="button-double-bet">×2</button>
        {QUICK.map((q) => (
          <button key={q} className={`gs-quick ${value === q ? "on" : ""}`} disabled={disabled || q > top} onClick={() => set(q)} data-testid={`button-quick-${q}`}>{q}</button>
        ))}
        <button className="gs-quick" disabled={disabled} onClick={() => set(top)} data-testid="button-max-bet">Макс</button>
      </div>
    </div>
  );
}

interface BettingPanelProps {
  balance: number;
  minBet: number;
  maxBet: number;
  onBet: (amount: number) => void;
  isPlaying: boolean;
  buttonText?: string;
  buttonVariant?: "default" | "destructive";
  disabled?: boolean;
  compact?: boolean;
}

export function BettingPanel({ minBet, maxBet, onBet, isPlaying, buttonText, disabled = false }: BettingPanelProps) {
  const { setGameActive, gameBalance } = useCurrency();
  const [amount, setAmount] = useState(minBet);
  const { hapticFeedback } = useTelegram();
  const { t } = useLanguage();

  // Mark game as active when playing
  useEffect(() => {
    setGameActive(isPlaying);
    return () => setGameActive(false);
  }, [isPlaying, setGameActive]);

  useEffect(() => {
    setAmount(Math.max(minBet, Math.min(50, maxBet, gameBalance)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minBet, maxBet]);

  const poor = amount > gameBalance;

  return (
    <div className="space-y-2.5" data-testid="betting-panel">
      <StakeRow value={amount} onChange={setAmount} min={minBet} max={Math.min(maxBet, gameBalance)} disabled={isPlaying} />
      <button
        className="gs-cta"
        onClick={() => { if (poor) return; hapticFeedback("heavy"); sfx.chips(); onBet(amount); }}
        disabled={disabled || isPlaying || poor || amount < minBet}
        data-testid="button-place-bet"
      >
        {poor ? "Недостаточно звёзд" : <>{buttonText || t("bet")}<span className="opacity-60">·</span>{formatStars(amount)}<StarIcon className="w-5 h-5 [&_path]:fill-[#3a1c02]" /></>}
      </button>
    </div>
  );
}
