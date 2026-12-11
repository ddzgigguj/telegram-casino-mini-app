import { Plus, Settings, User } from "lucide-react";
import { useTelegram } from "@/components/TelegramProvider";
import { AudioControls } from "@/components/AudioControls";
import { Stars } from "./StarIcon";
import { GsMark, GsWordmark } from "@/components/gs/Logo";

export const APP_NAME = (import.meta.env.VITE_APP_NAME as string | undefined) || "GRAND STAKE";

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
    <header className="sticky top-0 z-50 bg-[#0f0821]/85 backdrop-blur-xl">
      <div className="flex items-center gap-2 px-3 py-2">
        <div className="flex items-center gap-2 min-w-0">
          <GsMark className="w-9 h-9 flex-shrink-0" />
          <GsWordmark stacked className="text-[13px]" />
        </div>

        <div className="flex-1" />

        {user?.isAdmin && onOpenAdmin && (
          <button onClick={tap(onOpenAdmin)} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground" data-testid="button-admin">
            <Settings className="w-4 h-4" />
          </button>
        )}
        <AudioControls gameType="lobby" />

        <button onClick={tap(onOpenWallet)} className="flex items-center rounded-full bg-white/[.07] ring-1 ring-white/10 pl-3 pr-1 h-10 gap-2" data-testid="button-balance">
          <Stars value={user?.starsBalance ?? 0} className="text-sm" />
          <span className="w-8 h-8 rounded-full gold-btn flex items-center justify-center">
            <Plus className="w-4 h-4" strokeWidth={3} />
          </span>
        </button>

        <button onClick={tap(onOpenProfile)} className="w-10 h-10 rounded-full overflow-hidden flex-shrink-0 ring-2 ring-[#f6bd4a]/60" data-testid="button-profile">
          {user?.photoUrl ? (
            <img src={user.photoUrl} alt="" className="w-full h-full object-cover" />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-violet-500 to-violet-700 flex items-center justify-center">
              <User className="w-4 h-4 text-white" />
            </div>
          )}
        </button>
      </div>
    </header>
  );
}
