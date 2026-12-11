import type { ReactNode } from "react";
import { GameHeader } from "@/components/GameHeader";
import type { GameType } from "@shared/schema";

/** Full-height game screen: header, animated scene, control dock. */
export function GameShell({ title, game, balance, onBack, scene, dock, children, testId }: {
  title: string; game: GameType; balance: number; onBack: () => void;
  /** CSS background of the scene */ scene: string;
  dock: ReactNode; children: ReactNode; testId: string;
}) {
  return (
    <div className="gs-screen" style={{ background: scene }} data-testid={testId}>
      <GameHeader title={title} balance={balance} onBack={onBack} gameType={game as any} schemaGameType={game} />
      <main className="relative flex-1 min-h-0 flex flex-col overflow-hidden">{children}</main>
      <div className="gs-dock">{dock}</div>
    </div>
  );
}

export interface Chip { label: string; tone: "win" | "lose" | "mid" }

/** Last results, newest on the left. */
export function HistoryStrip({ items, empty }: { items: Chip[]; empty: string }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto hide-scrollbar px-3 h-9 items-center flex-shrink-0 relative z-10">
      {items.length === 0 && <span className="text-xs text-white/60">{empty}</span>}
      {items.map((c, i) => (
        <span key={items.length - i} className={`gs-chip ${c.tone} ${i === 0 ? "gs-pop" : ""}`}>{c.label}</span>
      ))}
    </div>
  );
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex-1 min-w-0 text-center">
      <div className="text-[11px] text-white/60">{label}</div>
      <div className="font-display font-bold text-[15px] text-white tabular-nums truncate">{children}</div>
    </div>
  );
}
