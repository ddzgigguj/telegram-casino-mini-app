import type { ReactNode } from "react";

/**
 * GRAND STAKE slot symbols in the classic casino style (fruits, bell, BAR, lucky 7),
 * drawn as glossy vectors in a 100x100 box. Ids are kept from the game's symbol table.
 */

const Gloss = ({ d, o = 0.55 }: { d: string; o?: number }) => <path d={d} fill="#fff" opacity={o} />;

const defs = (
  <defs>
    <radialGradient id="ss-cherry" cx=".35" cy=".3" r=".75"><stop offset="0" stopColor="#ff8a9a" /><stop offset=".45" stopColor="#e5143c" /><stop offset="1" stopColor="#7a0018" /></radialGradient>
    <radialGradient id="ss-lemon" cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#fffbc2" /><stop offset=".5" stopColor="#ffe23a" /><stop offset="1" stopColor="#c99a00" /></radialGradient>
    <radialGradient id="ss-orange" cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#ffd59a" /><stop offset=".5" stopColor="#ff8a1a" /><stop offset="1" stopColor="#b84a00" /></radialGradient>
    <radialGradient id="ss-plum" cx=".35" cy=".3" r=".8"><stop offset="0" stopColor="#e2a8ff" /><stop offset=".5" stopColor="#8b2bd6" /><stop offset="1" stopColor="#3d0b6e" /></radialGradient>
    <radialGradient id="ss-grape" cx=".35" cy=".3" r=".75"><stop offset="0" stopColor="#c9a2ff" /><stop offset=".55" stopColor="#6a2bd0" /><stop offset="1" stopColor="#2a0a63" /></radialGradient>
    <linearGradient id="ss-melon-rind" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#6fe36a" /><stop offset="1" stopColor="#11712a" /></linearGradient>
    <linearGradient id="ss-melon" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff6f86" /><stop offset="1" stopColor="#e3123f" /></linearGradient>
    <linearGradient id="ss-leaf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#8ef06a" /><stop offset="1" stopColor="#1f8a2c" /></linearGradient>
    <linearGradient id="ss-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff3b0" /><stop offset=".35" stopColor="#ffd23f" /><stop offset=".7" stopColor="#e09a12" /><stop offset="1" stopColor="#8a5300" /></linearGradient>
    <linearGradient id="ss-gold-edge" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#a86a00" /><stop offset="1" stopColor="#5a3300" /></linearGradient>
    <linearGradient id="ss-red7" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ff7a7a" /><stop offset=".45" stopColor="#ff1f3d" /><stop offset="1" stopColor="#9a0018" /></linearGradient>
    <linearGradient id="ss-bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3b3b4d" /><stop offset="1" stopColor="#0d0d16" /></linearGradient>
    <linearGradient id="ss-wild" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#b36bff" /><stop offset=".5" stopColor="#6a1fd6" /><stop offset="1" stopColor="#2c0a6e" /></linearGradient>
    <radialGradient id="ss-star" cx=".5" cy=".4" r=".6"><stop offset="0" stopColor="#fffbe0" /><stop offset=".4" stopColor="#ffd23f" /><stop offset="1" stopColor="#d97a00" /></radialGradient>
    <radialGradient id="ss-bonus-bg" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#ff5fa2" /><stop offset="1" stopColor="#9a0a5a" /></radialGradient>
  </defs>
);

const Cherry = (
  <g>
    <path d="M38 62 Q44 34 64 16 M66 60 Q64 36 64 16" stroke="#2f7d1f" strokeWidth="4.5" fill="none" strokeLinecap="round" />
    <path d="M64 16 Q78 8 88 18 Q76 26 64 16Z" fill="url(#ss-leaf)" />
    <path d="M66 17 Q76 14 84 18" stroke="#c6ff9e" strokeWidth="1.5" fill="none" opacity=".7" />
    <circle cx="36" cy="68" r="20" fill="url(#ss-cherry)" stroke="#5a0012" strokeWidth="1.5" />
    <circle cx="68" cy="66" r="20" fill="url(#ss-cherry)" stroke="#5a0012" strokeWidth="1.5" />
    <Gloss d="M26 60 Q30 52 38 52 Q32 56 30 64Z" o={0.75} />
    <Gloss d="M58 58 Q62 50 70 50 Q64 54 62 62Z" o={0.75} />
  </g>
);

const Lemon = (
  <g>
    <path d="M10 54 Q12 30 50 24 Q88 30 90 54 Q88 78 50 84 Q12 78 10 54Z" fill="url(#ss-lemon)" stroke="#a37a00" strokeWidth="1.5" />
    <path d="M8 54 L14 50 L14 58Z M92 54 L86 50 L86 58Z" fill="#e8c000" />
    {[[30, 44], [44, 38], [62, 42], [36, 64], [56, 66], [72, 56]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" fill="#d4a800" opacity=".7" />)}
    <path d="M50 24 Q56 12 70 12 Q64 22 50 24Z" fill="url(#ss-leaf)" />
    <Gloss d="M22 44 Q32 30 52 30 Q34 36 28 52Z" o={0.7} />
  </g>
);

const Orange = (
  <g>
    <circle cx="50" cy="56" r="34" fill="url(#ss-orange)" stroke="#8a3600" strokeWidth="1.5" />
    {[[34, 44], [50, 36], [66, 46], [40, 66], [58, 70], [72, 60], [30, 58]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" fill="#c25a00" opacity=".6" />)}
    <path d="M50 22 L50 14" stroke="#5a3a10" strokeWidth="4" strokeLinecap="round" />
    <path d="M51 18 Q66 6 80 16 Q66 26 51 18Z" fill="url(#ss-leaf)" />
    <path d="M54 18 Q66 13 76 16" stroke="#c6ff9e" strokeWidth="1.5" fill="none" opacity=".7" />
    <Gloss d="M26 44 Q34 28 52 26 Q36 34 32 52Z" o={0.7} />
  </g>
);

const Plum = (
  <g>
    <path d="M50 20 Q86 22 84 56 Q82 86 50 88 Q18 86 16 56 Q14 22 50 20Z" fill="url(#ss-plum)" stroke="#2a0650" strokeWidth="1.5" />
    <path d="M50 24 Q44 54 50 86" stroke="#3d0b6e" strokeWidth="2" fill="none" opacity=".55" />
    <path d="M50 22 Q52 12 58 8" stroke="#5a3a10" strokeWidth="3.5" fill="none" strokeLinecap="round" />
    <path d="M56 12 Q72 4 82 14 Q70 22 56 12Z" fill="url(#ss-leaf)" />
    <Gloss d="M26 42 Q32 28 44 26 Q34 36 32 52Z" o={0.6} />
  </g>
);

const Grapes = (
  <g>
    <path d="M50 18 Q52 10 60 6" stroke="#5a3a10" strokeWidth="3.5" fill="none" strokeLinecap="round" />
    <path d="M52 14 Q34 4 22 14 Q36 24 52 14Z" fill="url(#ss-leaf)" />
    {[[36, 30], [50, 28], [64, 30], [30, 44], [44, 44], [58, 44], [72, 44], [37, 58], [51, 58], [65, 58], [44, 72], [58, 72], [51, 85]].map(([x, y]) => (
      <g key={`${x}${y}`}>
        <circle cx={x} cy={y} r="9" fill="url(#ss-grape)" stroke="#22074f" strokeWidth="1" />
        <circle cx={x - 3} cy={y - 3} r="2.4" fill="#fff" opacity=".65" />
      </g>
    ))}
  </g>
);

const Watermelon = (
  <g>
    <path d="M8 40 Q50 104 92 40 Z" fill="url(#ss-melon-rind)" stroke="#0b4f1c" strokeWidth="1.5" />
    <path d="M14 40 Q50 94 86 40 Z" fill="#e9ffd9" />
    <path d="M18 40 Q50 88 82 40 Z" fill="url(#ss-melon)" />
    {[[34, 50], [50, 54], [66, 50], [42, 64], [58, 64], [50, 74]].map(([x, y]) => <ellipse key={`${x}${y}`} cx={x} cy={y} rx="2.2" ry="3.4" fill="#2a0a0a" />)}
    <path d="M18 40 L82 40" stroke="#fff" strokeWidth="2" opacity=".5" />
    <Gloss d="M24 44 Q34 60 44 66 Q30 62 22 46Z" o={0.35} />
  </g>
);

const Bell = (
  <g>
    <circle cx="50" cy="14" r="6" fill="url(#ss-gold)" stroke="url(#ss-gold-edge)" strokeWidth="2" />
    <path d="M50 18 Q24 20 24 52 L22 70 Q14 74 16 80 L84 80 Q86 74 78 70 L76 52 Q76 20 50 18Z" fill="url(#ss-gold)" stroke="#7a4a00" strokeWidth="2" />
    <path d="M18 76 L82 76" stroke="#b36e00" strokeWidth="3" />
    <circle cx="50" cy="86" r="7" fill="url(#ss-gold)" stroke="#7a4a00" strokeWidth="2" />
    <Gloss d="M34 30 Q40 24 48 24 Q38 32 36 62 L30 64 Q30 38 34 30Z" o={0.6} />
  </g>
);

const Bar = (
  <g>
    {[0, 1, 2].map((i) => (
      <g key={i} transform={`translate(0 ${i * 26})`}>
        <rect x="10" y="14" width="80" height="22" rx="5" fill="url(#ss-gold)" stroke="#6b3e00" strokeWidth="1.5" />
        <rect x="14" y="17" width="72" height="16" rx="3" fill="url(#ss-bar)" />
        <text x="50" y="30.5" textAnchor="middle" fontFamily="Unbounded Variable, Arial Black, sans-serif" fontWeight="900" fontSize="13" fill="#ffd23f" letterSpacing="2">BAR</text>
      </g>
    ))}
  </g>
);

const Seven = (
  <g>
    <path d="M18 14 H84 V28 Q60 52 52 88 H30 Q36 56 60 32 H18 Z" fill="url(#ss-gold-edge)" transform="translate(2 4)" />
    <path d="M18 14 H84 V28 Q60 52 52 88 H30 Q36 56 60 32 H18 Z" fill="url(#ss-gold)" />
    <path d="M23 19 H79 V27 Q56 50 48 83 H36 Q42 56 66 28 H23 Z" fill="url(#ss-red7)" />
    <Gloss d="M24 20 H76 L74 23 H26Z" o={0.6} />
    <Gloss d="M38 80 Q44 54 62 34 L66 32 Q48 54 42 80Z" o={0.35} />
  </g>
);

const Wild = (
  <g>
    <rect x="6" y="18" width="88" height="66" rx="14" fill="url(#ss-gold-edge)" />
    <rect x="6" y="14" width="88" height="66" rx="14" fill="url(#ss-gold)" />
    <rect x="11" y="19" width="78" height="56" rx="10" fill="url(#ss-wild)" />
    <path d="M14 22 H86 Q80 34 50 34 Q20 34 14 22Z" fill="#fff" opacity=".18" />
    <text x="50" y="57" textAnchor="middle" fontFamily="Unbounded Variable, Arial Black, sans-serif" fontWeight="900" fontSize="24" fill="#3a1c02" transform="translate(1.5 2)">WILD</text>
    <text x="50" y="57" textAnchor="middle" fontFamily="Unbounded Variable, Arial Black, sans-serif" fontWeight="900" fontSize="24" fill="url(#ss-gold)" stroke="#5a3300" strokeWidth="1">WILD</text>
    {[[18, 26], [82, 26], [18, 68], [82, 68]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2" fill="#ffe9a0" />)}
  </g>
);

const Scatter = (
  <g>
    <circle cx="50" cy="50" r="44" fill="url(#ss-bonus-bg)" stroke="url(#ss-gold)" strokeWidth="5" />
    {Array.from({ length: 12 }, (_, i) => (
      <path key={i} d="M50 50 L47 10 L53 10Z" fill="#fff" opacity=".12" transform={`rotate(${i * 30} 50 50)`} />
    ))}
    <path d="M50 14l9.5 21.5 23.5 2.5-17.5 15.5 5 23-20.5-12-20.5 12 5-23-17.5-15.5 23.5-2.5z" fill="url(#ss-star)" stroke="#8a4a00" strokeWidth="1.5" />
    <text x="50" y="58" textAnchor="middle" fontFamily="Unbounded Variable, Arial Black, sans-serif" fontWeight="900" fontSize="11" fill="#7a1a00">BONUS</text>
    <Gloss d="M22 34 Q30 16 50 12 Q32 22 26 40Z" o={0.4} />
  </g>
);

const art: Record<string, ReactNode> = {
  diamond_suit: Lemon,
  club_suit: Plum,
  spade_suit: Orange,
  heart_suit: Cherry,
  dice: Grapes,
  chips: Watermelon,
  cards: Bell,
  crown: Bar,
  gem: Seven,
  wild: Wild,
  scatter: Scatter,
};

/** Display names of the symbols (same ids as in the game's table). */
export const SLOT_SYMBOL_NAMES: Record<string, string> = {
  diamond_suit: "Лимон",
  club_suit: "Слива",
  spade_suit: "Апельсин",
  heart_suit: "Вишня",
  dice: "Виноград",
  chips: "Арбуз",
  cards: "Колокол",
  crown: "BAR",
  gem: "Семёрка",
  wild: "Wild",
  scatter: "Бонус",
};

export function SlotSymbol({ id, size = 48 }: { id: string; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-label={SLOT_SYMBOL_NAMES[id] ?? id} className="drop-shadow-[0_3px_4px_rgba(0,0,0,.45)]">
      {defs}
      {art[id] ?? Seven}
    </svg>
  );
}
