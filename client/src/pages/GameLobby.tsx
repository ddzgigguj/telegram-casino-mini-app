import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { gamesConfig, type GameType } from "@shared/schema";
import { GameCard } from "@/components/GameCard";
import { CasesArt } from "@/components/gs/TileArt";
import { OnlineCounter } from "@/components/LiveFeed";
import { LiveWinTicker } from "@/components/LiveWinTicker";
import { PromoSlideshow } from "@/components/PromoSlideshow";
import { VipChat } from "@/components/VipChat";
import RafflePanel from "@/components/RafflePanel";
import { DailyWheel } from "@/components/DailyWheel";
import { useLanguage } from "@/components/LanguageProvider";
import { useTelegram } from "@/components/TelegramProvider";
import { useAudio } from "@/components/AudioProvider";
import { useToast } from "@/hooks/use-toast";
import { Gift, MessageCircle, AlertTriangle, Users } from "lucide-react";
import { motion } from "framer-motion";
import type { MainTab } from "@/components/shell/BottomNav";

interface GameLobbyProps {
  isVip: boolean;
  vipTier?: string | null;
  totalDeposited?: number;
  odejs: string;
  onSelectGame: (gameId: GameType) => void;
  onOpenProfile: () => void;
  onOpenTab: (tab: MainTab) => void;
  onBalanceUpdate: (newBalance: number) => void;
}

interface GamesStatus {
  disabled: boolean;
  message: string | null;
}

/** "Games" tab: featured upgrader/cases, daily bonus and every casino game. */
export function GameLobby({ isVip, vipTier, totalDeposited, odejs, onSelectGame, onOpenProfile, onOpenTab, onBalanceUpdate }: GameLobbyProps) {
  const { user, hapticFeedback } = useTelegram();
  const { setCurrentGame } = useAudio();
  const { t } = useLanguage();
  const { toast } = useToast();
  const [showWheel, setShowWheel] = useState(false);
  const isAdmin = user?.isAdmin === true;

  const { data: gamesStatus } = useQuery<GamesStatus>({
    queryKey: ["/api/games-status"],
    refetchInterval: 30000,
  });

  const handleSelectGame = (gameId: GameType) => {
    if (gamesStatus?.disabled && !isAdmin) {
      hapticFeedback("heavy");
      toast({ title: t("gamesTemporarilyUnavailable"), description: gamesStatus.message || t("tryLater"), variant: "destructive" });
      return;
    }
    hapticFeedback("light");
    onSelectGame(gameId);
  };

  useEffect(() => {
    setCurrentGame("lobby");
  }, [setCurrentGame]);

  const tap = (fn: () => void) => () => { hapticFeedback("light"); fn(); };

  return (
    <div className="px-3 pt-3 pb-28 space-y-4" data-testid="page-game-lobby">
      <div className="flex items-center justify-between">
        <OnlineCounter />
      </div>
      <LiveWinTicker />

      {/* Featured: upgrader and cases */}
      <div className="grid grid-cols-2 gap-3">
        <motion.button whileTap={{ scale: 0.96 }} onClick={tap(() => onOpenTab("upgrade"))} className="relative overflow-hidden rounded-[22px] text-left h-36" data-testid="featured-upgrade">
          <img src="/covers/upgrade.webp" alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover object-[78%_50%]" />
          <div className="absolute inset-0" style={{ background: "linear-gradient(165deg, rgba(12,5,30,.8), rgba(12,5,30,0) 60%)" }} />
          <div className="absolute inset-0 rounded-[22px] pointer-events-none" style={{ boxShadow: "inset 0 2px 0 rgba(255,255,255,.28)" }} />
          <div className="relative p-3.5">
            <div className="font-display text-base font-extrabold text-white">Апгрейд</div>
            <div className="text-xs font-medium text-white/85 max-w-[110px]">Подарки до ×20</div>
          </div>
        </motion.button>
        <motion.button whileTap={{ scale: 0.96 }} onClick={tap(() => onOpenTab("cases"))} className="relative overflow-hidden rounded-[22px] text-left h-36" data-testid="featured-cases">
          <CasesArt className="absolute inset-0 w-full h-full" />
          <div className="absolute inset-0" style={{ background: "linear-gradient(165deg, rgba(12,5,30,.8), rgba(12,5,30,0) 60%)" }} />
          <div className="absolute inset-0 rounded-[22px] pointer-events-none" style={{ boxShadow: "inset 0 2px 0 rgba(255,255,255,.28)" }} />
          <div className="relative p-3.5">
            <div className="font-display text-base font-extrabold text-white">Кейсы</div>
            <div className="text-xs font-medium text-white/85 max-w-[110px]">NFT и звёзды внутри</div>
          </div>
        </motion.button>
      </div>

      <PromoSlideshow onSelectGame={handleSelectGame} />

      {/* Bonuses */}
      <div className="grid grid-cols-2 gap-2.5">
        <button onClick={tap(() => setShowWheel(true))} className="panel p-3 flex items-center gap-2.5 text-left" data-testid="nav-wheel">
          <div className="w-10 h-10 rounded-xl gold-btn flex items-center justify-center flex-shrink-0"><Gift className="w-5 h-5" /></div>
          <div className="min-w-0">
            <div className="text-sm font-bold">{t("wheel")}</div>
            <div className="text-[11px] text-muted-foreground truncate">Бесплатно раз в день</div>
          </div>
        </button>
        <button onClick={tap(onOpenProfile)} className="panel p-3 flex items-center gap-2.5 text-left" data-testid="banner-referral">
          <div className="w-10 h-10 rounded-xl bg-violet-500/25 flex items-center justify-center flex-shrink-0"><Users className="w-5 h-5 text-violet-300" /></div>
          <div className="min-w-0">
            <div className="text-sm font-bold">Друзья</div>
            <div className="text-[11px] text-muted-foreground truncate">{t("inviteFriendsEarn")}</div>
          </div>
        </button>
      </div>

      {/* Games */}
      <section id="games-section">
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="font-display text-xl font-extrabold">{t("games")}</h2>
        </div>

        {gamesStatus?.disabled && !isAdmin && (
          <div className="mb-3 p-3 bg-destructive/10 border border-destructive/30 rounded-xl" data-testid="banner-games-disabled">
            <div className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="w-4 h-4" />
              <span className="font-semibold text-sm">{t("gamesTemporarilyUnavailable")}</span>
            </div>
            {gamesStatus.message && <p className="text-xs text-destructive/80 ml-6 mt-1">{gamesStatus.message}</p>}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          {gamesConfig
            .filter((game) => game.id !== "aviamasters" && game.id !== "egypt")
            .map((game, index) => (
              <motion.div key={game.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04 }}>
                <GameCard
                  game={game}
                  globallyDisabled={gamesStatus?.disabled && !isAdmin}
                  onClick={() => { if (!game.disabled) handleSelectGame(game.id); }}
                />
              </motion.div>
            ))}
        </div>
      </section>

      <section>
        <VipChat isVip={isVip} vipTier={vipTier} odejs={odejs} isAdmin={isAdmin} />
      </section>

      <section>
        <RafflePanel
          odejs={odejs}
          username={user?.username || undefined}
          firstName={user?.firstName || undefined}
          vipTier={vipTier || undefined}
          totalDeposited={totalDeposited}
        />
      </section>

      <footer className="py-4 text-center space-y-1.5">
        <p className="text-xs text-muted-foreground">{t("fairPlayDescription")}</p>
        <div className="flex items-center justify-center gap-1.5 text-muted-foreground text-xs">
          <MessageCircle className="w-3.5 h-3.5" />
          {t("support")}: <a href="https://t.me/grandStake_help" className="text-primary" target="_blank" rel="noopener noreferrer">@grandStake_help</a>
        </div>
      </footer>

      <DailyWheel odejs={odejs} isOpen={showWheel} onClose={() => setShowWheel(false)} onBalanceUpdate={onBalanceUpdate} />
    </div>
  );
}
