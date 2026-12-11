import { Zap } from "lucide-react";

/** Toggle for the fast animation; the result is the same, only the reel is quicker. */
export function QuickSpinButton({ quick, onChange, disabled }: { quick: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!quick)}
      className={`h-14 px-3 rounded-[1.1rem] border flex items-center gap-1 text-xs font-bold transition shrink-0 ${quick ? "border-transparent gold-btn" : "panel-soft border-white/10 text-muted-foreground"}`}
      aria-pressed={quick}
      title="Быстрая прокрутка"
      data-testid="button-quick-spin"
    >
      <Zap className={`w-4 h-4 ${quick ? "fill-current" : ""}`} />
      Быстро
    </button>
  );
}
