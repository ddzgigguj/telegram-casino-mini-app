import { type GameConfig, gameNamesRu } from "@shared/schema";
import { useTelegram } from "./TelegramProvider";
import { useLanguage } from "./LanguageProvider";
import { Lock } from "lucide-react";
import { TileArt } from "./gs/TileArt";

/** Illustrated covers (Canva, Hugging Face Qwen-Image); other games use the SVG art. */
const COVERS: Record<string, string> = {
  crash: "/covers/crash.webp",
  mines: "/covers/mines.webp",
  dice: "/covers/dice.webp",
  blackjack: "/covers/blackjack.webp",
  poker: "/covers/poker.webp",
  luxe: "/covers/luxe.webp",
  scissors: "/covers/scissors.webp",
  turtle: "/covers/turtle.webp",
  minedrop: "/covers/minedrop.webp",
};

interface GameCardProps {
  game: GameConfig;
  onClick: () => void;
  globallyDisabled?: boolean;
}

/** Tall illustrated lobby tile. */
export function GameCard({ game, onClick, globallyDisabled }: GameCardProps) {
  const { hapticFeedback } = useTelegram();
  const { language } = useLanguage();
  const isDisabled = game.disabled === true || globallyDisabled === true;

  return (
    <button
      onClick={() => {
        if (isDisabled) { hapticFeedback("rigid"); return; }
        hapticFeedback("medium");
        onClick();
      }}
      className={`relative w-full aspect-[5/6] text-left rounded-[22px] overflow-hidden transition-transform ${isDisabled ? "opacity-60 grayscale cursor-not-allowed" : "active:scale-[0.96]"}`}
      data-testid={`card-game-${game.id}`}
      disabled={isDisabled}
    >
      {COVERS[game.id]
        ? <img src={COVERS[game.id]} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
        : <TileArt id={game.id} className="absolute inset-0 w-full h-full" />}
      <div className="absolute inset-x-0 bottom-0 h-1/2" style={{ background: "linear-gradient(to top, rgba(12,5,30,.95), rgba(12,5,30,0))" }} />
      <div className="absolute inset-0 rounded-[22px] pointer-events-none" style={{ boxShadow: "inset 0 2px 0 rgba(255,255,255,.28), inset 0 0 0 1px rgba(255,255,255,.12)" }} />
      {isDisabled && <div className="absolute top-2.5 right-2.5 bg-black/70 rounded-full p-1.5"><Lock className="w-4 h-4 text-white" /></div>}
      <h3 className="absolute bottom-3 inset-x-3.5 font-display font-extrabold text-[15px] text-white leading-tight drop-shadow">
        {language === "ru" ? gameNamesRu[game.id] : game.name}
      </h3>
    </button>
  );
}
