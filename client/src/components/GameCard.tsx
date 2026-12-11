import { type GameConfig, gameNamesRu, gameDescriptionsRu } from "@shared/schema";
import { useTelegram } from "./TelegramProvider";
import { useLanguage } from "./LanguageProvider";
import { Lock } from "lucide-react";
import { formatStars, STARS_PER_USD } from "@/lib/stars";

import crashImg from "@/assets/games/crash.png";
import blackjackImg from "@/assets/games/blackjack.png";
import minesImg from "@/assets/games/mines.png";
import diceImg from "@/assets/games/dice.png";
import slotImg from "@/assets/games/slot.png";
import scissorImg from "@/assets/games/scissor.png";
import turtleImg from "@/assets/games/turtle.png";
import pokerImg from "@assets/30C0D9DA-51CD-4072-813F-B9B0D74BB1B6_1764511789944.jpeg";
import aviamastersImg from "@assets/generated_images/red_biplane_game_asset.png";
import luxeImg from "@assets/IMG_7968_1765890210673.jpeg";
import egyptImg from "@assets/generated_images/egypt_slot_game_lobby_icon.png";
import minedropImg from "@assets/generated_images/minecraft_style_minedrop_game.png";

interface GameCardProps {
  game: GameConfig;
  onClick: () => void;
  globallyDisabled?: boolean;
}

const gameImages: Record<string, string> = {
  poker: pokerImg,
  aviamasters: aviamastersImg,
  crash: crashImg,
  blackjack: blackjackImg,
  mines: minesImg,
  dice: diceImg,
  slots: slotImg,
  scissors: scissorImg,
  turtle: turtleImg,
  luxe: luxeImg,
  egypt: egyptImg,
  minedrop: minedropImg,
};

export function GameCard({ game, onClick, globallyDisabled }: GameCardProps) {
  const { hapticFeedback } = useTelegram();
  const { language } = useLanguage();
  const gameImage = gameImages[game.id];
  const isDisabled = game.disabled === true || globallyDisabled === true;

  const handleClick = () => {
    if (isDisabled) {
      hapticFeedback("rigid");
      return;
    }
    hapticFeedback("medium");
    onClick();
  };

  return (
    <button
      onClick={handleClick}
      className={`relative w-full aspect-[4/5] text-left rounded-2xl overflow-hidden border border-card-border bg-gradient-to-br ${game.gradient} transition-transform group ${
        isDisabled ? "opacity-60 cursor-not-allowed" : "active:scale-[0.97]"
      }`}
      data-testid={`card-game-${game.id}`}
      disabled={isDisabled}
    >
      {gameImage ? (
        <img src={gameImage} alt={game.name} className={`absolute inset-0 w-full h-full object-cover ${isDisabled ? "grayscale" : ""}`} />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-5xl font-black text-white/40">{game.name[0]}</span>
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-[#070b1c] via-[#070b1c]/30 to-transparent" />
      {isDisabled && (
        <div className="absolute top-2 right-2 bg-black/70 rounded-full p-1.5">
          <Lock className="w-4 h-4 text-white" />
        </div>
      )}
      <div className="absolute bottom-0 inset-x-0 p-2.5">
        <h3 className="text-[15px] font-black text-white leading-tight truncate">
          {language === "ru" ? gameNamesRu[game.id] : game.name}
        </h3>
        <p className="text-[11px] text-white/60 truncate">
          {language === "ru" ? gameDescriptionsRu[game.id] : game.description}
        </p>
        <span className="inline-flex mt-1 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-black/40 text-amber-300">
          {formatStars(game.minBet * STARS_PER_USD)}–{formatStars(game.maxBet * STARS_PER_USD)} ★
        </span>
      </div>
    </button>
  );
}