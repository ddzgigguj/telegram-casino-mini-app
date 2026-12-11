import { useEffect } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useAudio, type GameType } from "./AudioProvider";

interface AudioControlsProps {
  gameType?: GameType;
}

export function AudioControls({ gameType = "lobby" }: AudioControlsProps) {
  const {
    settings,
    setCurrentGame,
    toggleMusic,
    toggleSound,
  } = useAudio();

  useEffect(() => {
    setCurrentGame(gameType);
  }, [gameType, setCurrentGame]);

  const isEnabled = settings.musicEnabled || settings.soundEnabled;

  const handleToggle = () => {
    if (isEnabled) {
      if (settings.musicEnabled) toggleMusic();
      if (settings.soundEnabled) toggleSound();
    } else {
      if (!settings.musicEnabled) toggleMusic();
      if (!settings.soundEnabled) toggleSound();
    }
  };

  return (
    <button
      onClick={handleToggle}
      aria-label="Звук"
      className="h-9 w-9 rounded-full flex items-center justify-center text-white/75 active:scale-90 transition-transform"
      data-testid="button-toggle-audio"
    >
      {isEnabled ? (
        <Volume2 className="h-[18px] w-[18px]" />
      ) : (
        <VolumeX className="h-[18px] w-[18px] opacity-50" />
      )}
    </button>
  );
}
