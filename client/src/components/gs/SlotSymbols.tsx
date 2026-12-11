import type { ReactNode } from "react";

/** GRAND STAKE slot symbols, drawn in a 100x100 box. */
const Suit = ({ d, a, b }: { d: string; a: string; b: string }) => (
  <g>
    <path d={d} fill={b} transform="translate(0 4)" />
    <path d={d} fill={a} />
    <path d={d} fill="#fff" opacity=".22" transform="translate(50 50) scale(.55) translate(-58 -62)" />
  </g>
);

const HEART = "M50 84C18 62 12 46 12 34 12 22 22 14 32 14c8 0 14 4 18 11 4-7 10-11 18-11 10 0 20 8 20 20 0 12-6 28-38 50Z";
const DIAMOND = "M50 10 82 50 50 90 18 50Z";
const SPADE = "M50 10C34 30 14 40 14 58c0 12 9 19 19 19 7 0 11-3 14-7-1 8-4 14-10 18h26c-6-4-9-10-10-18 3 4 7 7 14 7 10 0 19-7 19-19 0-18-20-28-36-48Z";
const CLUB = "M50 12c-11 0-19 8-19 18 0 4 1 7 3 10-3-2-6-2-9-2-10 0-17 8-17 18s7 18 17 18c8 0 13-4 16-9-1 9-4 15-10 19h38c-6-4-9-10-10-19 3 5 8 9 16 9 10 0 17-8 17-18s-7-18-17-18c-3 0-6 0-9 2 2-3 3-6 3-10 0-10-8-18-19-18Z";

const art: Record<string, ReactNode> = {
  heart_suit: <Suit d={HEART} a="#ff4f81" b="#a3163a" />,
  diamond_suit: <Suit d={DIAMOND} a="#ff7a3d" b="#b3401a" />,
  spade_suit: <Suit d={SPADE} a="#8a68ff" b="#3c21a8" />,
  club_suit: <Suit d={CLUB} a="#3df0a2" b="#0c8a55" />,
  dice: (
    <g>
      <rect x="16" y="20" width="64" height="64" rx="14" fill="#c4124c" transform="rotate(-10 48 52)" />
      <rect x="16" y="16" width="64" height="64" rx="14" fill="#ff4f81" transform="rotate(-10 48 48)" />
      <g fill="#fff" transform="rotate(-10 48 48)">{[[32, 32], [64, 32], [48, 48], [32, 64], [64, 64]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="6" />)}</g>
    </g>
  ),
  chips: (
    <g>
      {[0, 1, 2].map((i) => (
        <g key={i} transform={`translate(50 ${70 - i * 12})`}>
          <ellipse rx="34" ry="13" cy="5" fill="#8f5510" /><ellipse rx="34" ry="13" fill={i === 2 ? "#ffce6b" : "#f09a2a"} />
          <ellipse rx="34" ry="13" fill="none" stroke="#fff" strokeWidth="5" strokeDasharray="9 9" />
          <ellipse rx="20" ry="7" fill={i === 2 ? "#ffe39a" : "#ffc46b"} />
        </g>
      ))}
    </g>
  ),
  cards: (
    <g>
      <rect x="16" y="22" width="44" height="62" rx="7" fill="#fffaf0" transform="rotate(-14 38 53)" stroke="#d9cbb0" />
      <rect x="40" y="16" width="44" height="62" rx="7" fill="#fffaf0" transform="rotate(10 62 47)" stroke="#d9cbb0" />
      <text x="63" y="58" textAnchor="middle" fontFamily="Unbounded Variable" fontWeight="900" fontSize="30" fill="#e0234f" transform="rotate(10 62 47)">A</text>
    </g>
  ),
  crown: (
    <g>
      <path d="M14 74 10 30 32 48 50 18 68 48 90 30 86 74Z" fill="#b8730f" transform="translate(0 4)" />
      <path d="M14 74 10 30 32 48 50 18 68 48 90 30 86 74Z" fill="#ffce6b" />
      <path d="M14 74 10 30 32 48 50 18 50 74Z" fill="#fff" opacity=".2" />
      <rect x="14" y="70" width="72" height="12" rx="4" fill="#f09a2a" />
      <circle cx="50" cy="56" r="7" fill="#ff4f81" /><circle cx="30" cy="62" r="5" fill="#5ff0ff" /><circle cx="70" cy="62" r="5" fill="#5ff0ff" />
    </g>
  ),
  gem: (
    <g transform="translate(50 52) scale(1.25)">
      <path d="M-20-24H20L34-6 0 34-34-6Z" fill="#22c9e8" />
      <path d="M-20-24-34-6H-14Z" fill="#8dfff0" /><path d="M-20-24H20L14-6H-14Z" fill="#8dfff0" opacity=".85" />
      <path d="M-14-6H14L0 34Z" fill="#22c9e8" /><path d="M14-6H34L0 34Z" fill="#0a6fc2" /><path d="M20-24 34-6H14Z" fill="#0a6fc2" opacity=".75" />
      <path d="M-16-21-10-21-16-9-22-9Z" fill="#fff" opacity=".85" />
    </g>
  ),
  wild: (
    <g>
      <rect x="8" y="18" width="84" height="64" rx="16" fill="#4a1f86" />
      <rect x="8" y="14" width="84" height="64" rx="16" fill="#8a68ff" />
      <text x="50" y="62" textAnchor="middle" fontFamily="Unbounded Variable" fontWeight="900" fontSize="34" fill="#ffe39a" stroke="#7a3f05" strokeWidth="2">WILD</text>
    </g>
  ),
  scatter: (
    <g>
      <path d="M50 6l11 25 27 3-20 18 6 27-24-14-24 14 6-27-20-18 27-3z" fill="#b8730f" transform="translate(0 4)" />
      <path d="M50 6l11 25 27 3-20 18 6 27-24-14-24 14 6-27-20-18 27-3z" fill="#ffce6b" />
      <text x="50" y="62" textAnchor="middle" fontFamily="Unbounded Variable" fontWeight="900" fontSize="20" fill="#3a1c02">FS</text>
    </g>
  ),
};

export function SlotSymbol({ id, size = 48 }: { id: string; size?: number }) {
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-label={id} className="drop-shadow-[0_3px_4px_rgba(0,0,0,.45)]">
      {art[id] ?? art.gem}
    </svg>
  );
}
