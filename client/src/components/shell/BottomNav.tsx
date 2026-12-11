import { Gamepad2, Package, TrendingUp, Backpack } from "lucide-react";
import { useTelegram } from "@/components/TelegramProvider";

export type MainTab = "games" | "cases" | "upgrade" | "inventory";

const TABS: { id: MainTab; label: string; icon: typeof Gamepad2 }[] = [
  { id: "games", label: "Игры", icon: Gamepad2 },
  { id: "cases", label: "Кейсы", icon: Package },
  { id: "upgrade", label: "Апгрейд", icon: TrendingUp },
  { id: "inventory", label: "Предметы", icon: Backpack },
];

export function BottomNav({ active, onChange }: { active: MainTab; onChange: (tab: MainTab) => void }) {
  const { hapticFeedback } = useTelegram();
  return (
    <nav className="fixed bottom-0 inset-x-0 z-50 border-t border-border/60 bg-background/90 backdrop-blur-xl safe-bottom">
      <div className="grid grid-cols-4 max-w-lg mx-auto">
        {TABS.map(({ id, label, icon: Icon }) => {
          const on = id === active;
          return (
            <button
              key={id}
              onClick={() => { hapticFeedback("light"); onChange(id); }}
              className={`relative flex flex-col items-center gap-1 pt-2.5 pb-1.5 text-[11px] font-medium transition-colors ${on ? "text-primary" : "text-muted-foreground"}`}
              data-testid={`nav-${id}`}
            >
              {on && <span className="absolute top-0 h-0.5 w-8 rounded-full bg-primary" />}
              <Icon className="w-5 h-5" strokeWidth={on ? 2.5 : 2} />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
