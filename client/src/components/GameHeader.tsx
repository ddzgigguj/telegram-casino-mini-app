import { useEffect } from "react";
import { ChevronLeft } from "lucide-react";
import { BalanceDisplay } from "./BalanceDisplay";
import { AudioControls } from "./AudioControls";
import { GameHelp } from "./GameHelp";
import { useTelegram } from "./TelegramProvider";
import { type GameType } from "./AudioProvider";
import { type GameType as SchemaGameType } from "@shared/schema";

interface GameHeaderProps {
  title: string;
  balance: number;
  starsBalance?: number;
  onBack: () => void;
  gameType?: GameType;
  schemaGameType?: SchemaGameType;
}

export function GameHeader({ title, balance, starsBalance = 0, onBack, gameType = "lobby", schemaGameType }: GameHeaderProps) {
  const { hapticFeedback, showBackButton, hideBackButton, isTelegram } = useTelegram();

  useEffect(() => {
    if (isTelegram) {
      showBackButton(() => {
        hapticFeedback("light");
        onBack();
      });
    }
    return () => {
      if (isTelegram) hideBackButton();
    };
  }, [isTelegram, onBack, showBackButton, hideBackButton, hapticFeedback]);

  return (
    <header className="relative z-50 flex items-center gap-1.5 px-2.5 h-14 flex-shrink-0">
      {!isTelegram && (
        <button
          onClick={() => { hapticFeedback("light"); onBack(); }}
          className="w-9 h-9 rounded-full bg-black/35 text-white flex items-center justify-center flex-shrink-0 active:scale-90 transition-transform"
          aria-label="Назад"
          data-testid="button-back"
        >
          <ChevronLeft className="w-5 h-5" />
        </button>
      )}
      <h1 className="font-display font-bold text-[15px] text-white truncate flex-1 pl-1">{title}</h1>
      {schemaGameType && <GameHelp gameType={schemaGameType} />}
      <AudioControls gameType={gameType} />
      <BalanceDisplay balance={balance} starsBalance={starsBalance} showToggle={false} />
    </header>
  );
}
