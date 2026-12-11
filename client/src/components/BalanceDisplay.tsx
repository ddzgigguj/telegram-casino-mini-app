import { useTelegram } from "./TelegramProvider";
import { Stars } from "./shell/StarIcon";

interface BalanceDisplayProps {
  /** Kept for old callers; the Stars balance of the signed-in user is always shown. */
  balance?: number;
  starsBalance?: number;
  className?: string;
  onClick?: () => void;
  currency?: "USDT" | "TON";
  showToggle?: boolean;
  compact?: boolean;
}

/** Stars balance pill (Stars are the only playing currency). */
export function BalanceDisplay({ className = "", onClick }: BalanceDisplayProps) {
  const { user } = useTelegram();
  return (
    <button
      className={`flex items-center rounded-full bg-black/40 ring-1 ring-white/10 px-3 h-9 flex-shrink-0 ${className}`}
      onClick={onClick}
      data-testid="button-balance"
    >
      <span data-testid="text-balance"><Stars value={user?.starsBalance ?? 0} className="text-sm" iconClass="w-4 h-4" /></span>
    </button>
  );
}

/** Read-only balance for game screens. */
export function GameBalanceDisplay({ balance, className = "" }: { balance: number; className?: string }) {
  return (
    <div className={`flex items-center rounded-full bg-black/40 ring-1 ring-white/10 px-3 h-9 flex-shrink-0 ${className}`} data-testid="game-balance-display">
      <span data-testid="text-game-balance"><Stars value={balance} className="text-sm" iconClass="w-4 h-4" /></span>
    </div>
  );
}
