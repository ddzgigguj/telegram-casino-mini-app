import { Gamepad2, Package, TrendingUp, Backpack } from "lucide-react";
import { motion } from "framer-motion";
import { useTelegram } from "@/components/TelegramProvider";

export type MainTab = "games" | "cases" | "upgrade" | "inventory";

const TABS: { id: MainTab; label: string; icon: typeof Gamepad2 }[] = [
  { id: "games", label: "Игры", icon: Gamepad2 },
  { id: "cases", label: "Кейсы", icon: Package },
  { id: "upgrade", label: "Апгрейд", icon: TrendingUp },
  { id: "inventory", label: "Предметы", icon: Backpack },
];

/** Floating pill navigation with a gold sliding highlight. */
export function BottomNav({ active, onChange }: { active: MainTab; onChange: (tab: MainTab) => void }) {
  const { hapticFeedback } = useTelegram();
  return (
    <nav className="fixed bottom-0 inset-x-0 z-50 px-3 pointer-events-none" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 10px)" }}>
      <div
        className="pointer-events-auto grid grid-cols-4 max-w-md mx-auto p-1.5 rounded-[26px] bg-[#221640]/95 backdrop-blur-xl"
        style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,.14), 0 12px 32px rgba(0,0,0,.55)" }}
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const on = id === active;
          return (
            <button
              key={id}
              onClick={() => { hapticFeedback("light"); onChange(id); }}
              aria-current={on ? "page" : undefined}
              className={`relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold transition-colors ${on ? "text-[#3a1c02]" : "text-white/65"}`}
              data-testid={`nav-${id}`}
            >
              {on && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-[20px] gold-btn" transition={{ type: "spring", stiffness: 420, damping: 32 }} />}
              <Icon className="relative w-5 h-5" strokeWidth={on ? 2.5 : 2} />
              <span className="relative">{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
