import { Plus, Settings, User } from "lucide-react";
import { useTelegram } from "@/components/TelegramProvider";
import { AudioControls } from "@/components/AudioControls";
import { Stars, StarIcon } from "./StarIcon";

export const APP_NAME = (import.meta.env.VITE_APP_NAME as string | undefined) || "Star Gifts";

interface AppHeaderProps {
  onOpenWallet: () => void;
  onOpenProfile: () => void;
  onOpenAdmin?: () => void;
}

/** Top bar of the main tabs: logo, Stars balance, deposit button and avatar. */
export function AppHeader({ onOpenWallet, onOpenProfile, onOpenAdmin }: AppHeaderProps) {
  const { user, hapticFeedback } = useTelegram();
  const tap = (fn: () => void) => () => { hapticFeedback("light"); fn(); };

  return (
    <header className="sticky top-0 z-50 border-b border-border/60 bg-background/85 backdrop-blur-xl">
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="w-8 h-8 rounded-xl gold-btn flex items-center justify-center flex-shrink-0">
            <StarIcon className="w-5 h-5 [&_path]:fill-[#1a1f3a]" />
          </div>
          <span className="font-black tracking-tight text-[15px] truncate">{APP_NAME}</span>
        </div>

        <div className="flex-1" />

        {user?.isAdmin && onOpenAdmin && (
          <button onClick={tap(onOpenAdmin)} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground" data-testid="button-admin">
            <Settings className="w-4 h-4" />
          </button>
        )}
        <AudioControls gameType="lobby" />

        <button onClick={tap(onOpenWallet)} className="flex items-center rounded-xl panel-soft pl-2.5 pr-1 py-1 gap-2" data-testid="button-balance">
          <Stars value={user?.starsBalance ?? 0} className="text-sm" />
          <span className="w-6 h-6 rounded-lg gold-btn flex items-center justify-center">
            <Plus className="w-4 h-4" strokeWidth={3} />
          </span>
        </button>

        <button onClick={tap(onOpenProfile)} className="w-9 h-9 rounded-full overflow-hidden flex-shrink-0 ring-2 ring-primary/40" data-testid="button-profile">
          {user?.photoUrl ? (
            <img src={user.photoUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-indigo-500 to-violet-700 flex items-center justify-center">
              <User className="w-4 h-4 text-white" />
            </div>
          )}
        </button>
      </div>
    </header>
  );
}
