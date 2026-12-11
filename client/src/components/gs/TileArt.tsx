import type { ReactNode } from "react";

/** Illustrated lobby covers and shared game art for GRAND STAKE. Pure SVG: sharp and weightless. */

const Stars = ({ seed = 1, n = 22 }: { seed?: number; n?: number }) => (
  <g fill="#fff">
    {Array.from({ length: n }, (_, i) => {
      const x = (i * 73 * seed + 17) % 200, y = (i * 41 * seed + 11) % 150, r = 0.5 + ((i * 7) % 5) * 0.28;
      return <circle key={i} cx={x} cy={y} r={r} style={{ animation: `gs-twinkle ${2 + (i % 4)}s ${-(i % 7)}s infinite` }} />;
    })}
  </g>
);

const G = ({ id, c, r }: { id: string; c: string[]; r?: boolean }) => {
  const stops = c.map((x, i) => <stop key={i} offset={i / (c.length - 1)} stopColor={x} />);
  return r ? <radialGradient id={id}>{stops}</radialGradient> : <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">{stops}</linearGradient>;
};

const Rays = ({ cx, cy, color, o = 0.18 }: { cx: number; cy: number; color: string; o?: number }) => (
  <g opacity={o} fill={color}>
    {Array.from({ length: 14 }, (_, i) => <path key={i} d={`M${cx} ${cy}L${cx - 14} ${cy - 260}L${cx + 14} ${cy - 260}Z`} transform={`rotate(${(i * 360) / 14} ${cx} ${cy})`} />)}
  </g>
);

export const Coin = ({ x, y, r = 14, rot = 0 }: { x: number; y: number; r?: number; rot?: number }) => (
  <g transform={`translate(${x} ${y}) rotate(${rot})`}>
    <circle r={r} cy={r * 0.16} fill="#a85a10" /><circle r={r} fill="#f3b43c" /><circle r={r * 0.78} fill="#ffe39a" />
    <path d="M0-8 2.4-2.8 8-2.2 3.8 1.6 5 7.2 0 4.4-5 7.2-3.8 1.6-8-2.2-2.4-2.8Z" transform={`scale(${r / 14})`} fill="#dd8f2b" />
  </g>
);

export const PokerChip = ({ x, y, r = 22, c = "#e0335f", squash = 1 }: { x: number; y: number; r?: number; c?: string; squash?: number }) => (
  <g transform={`translate(${x} ${y}) scale(1 ${squash})`}>
    <circle cy={r * 0.2} r={r} fill="rgba(0,0,0,.45)" /><circle r={r} fill={c} />
    <circle r={r * 0.82} fill="none" stroke="#fff" strokeWidth={r * 0.3} strokeDasharray={`${r * 0.43} ${r * 0.43}`} />
    <circle r={r * 0.62} fill={c} /><circle r={r * 0.55} fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.2" />
    <path d="M-7 4V-5l4 3 3-5 3 5 4-3v9z" transform={`scale(${r / 20})`} fill="#ffe39a" />
  </g>
);

const CardArt = ({ x, y, rot, v, s, red }: { x: number; y: number; rot: number; v: string; s: string; red?: boolean }) => (
  <g transform={`translate(${x} ${y}) rotate(${rot})`}>
    <rect x="-33" y="-46" width="66" height="94" rx="8" fill="rgba(0,0,0,.35)" transform="translate(3 5)" />
    <rect x="-33" y="-48" width="66" height="94" rx="8" fill="#fffaf0" />
    <g fill={red ? "#e0234f" : "#21163d"} fontFamily="Unbounded Variable, sans-serif" fontWeight="800">
      <text x="-27" y="-28" fontSize="17">{v}</text><text x="-26" y="-11" fontSize="15">{s}</text>
      <text x="0" y="24" fontSize="46" textAnchor="middle">{s}</text>
    </g>
  </g>
);

export const Gem = ({ x = 0, y = 0, k = 1, a = "#8dfff0", b = "#22c9e8", c = "#0a6fc2" }: { x?: number; y?: number; k?: number; a?: string; b?: string; c?: string }) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    <path d="M-20-24H20L34-6 0 34-34-6Z" fill={b} />
    <path d="M-20-24-34-6H-14Z" fill={a} /><path d="M20-24 34-6H14Z" fill={c} opacity=".75" />
    <path d="M-20-24H20L14-6H-14Z" fill={a} opacity=".85" /><path d="M-14-6H14L0 34Z" fill={b} /><path d="M14-6H34L0 34Z" fill={c} /><path d="M-34-6H-14L0 34Z" fill={b} opacity=".7" />
    <path d="M-16-21-10-21-16-9-22-9Z" fill="#fff" opacity=".8" />
  </g>
);

export const Bomb = ({ x = 0, y = 0, k = 1 }: { x?: number; y?: number; k?: number }) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    <path d="M14-20Q24-38 36-30" fill="none" stroke="#c9a26a" strokeWidth="4" strokeLinecap="round" />
    <path d="M36-42l3 8 9-1-6 7 5 7-9-1-4 8-3-9-9-1 7-5-2-9z" fill="#ffcf4d" /><circle cx="36" cy="-29" r="4" fill="#fff6d6" />
    <rect x="4" y="-28" width="16" height="12" rx="3" transform="rotate(28 12 -22)" fill="#4a3b72" />
    <circle r="26" fill="#171028" /><circle r="26" cx="-2" cy="-2" fill="#32264f" /><circle r="22" cx="-1" cy="1" fill="#1f1638" />
    <ellipse cx="-10" cy="-11" rx="7" ry="4.5" transform="rotate(-38 -10 -11)" fill="#fff" opacity=".75" />
  </g>
);

/** GRAND STAKE rocket, nose pointing up, centred at 0,0. */
export const Rocket = ({ flame = true }: { flame?: boolean }) => (
  <g>
    {flame && (
      <g>
        <path d="M-13 44Q0 112 13 44Z" fill="#ff7a2f"><animate attributeName="d" values="M-13 44Q0 112 13 44Z;M-15 44Q0 92 15 44Z;M-13 44Q0 112 13 44Z" dur=".22s" repeatCount="indefinite" /></path>
        <path d="M-8 44Q0 84 8 44Z" fill="#ffe08a"><animate attributeName="d" values="M-8 44Q0 84 8 44Z;M-9 44Q0 70 9 44Z;M-8 44Q0 84 8 44Z" dur=".18s" repeatCount="indefinite" /></path>
      </g>
    )}
    <path d="M-18 8-36 38-34 48-14 36Z" fill="#c7295f" /><path d="M18 8 36 38 34 48 14 36Z" fill="#8f1a4c" />
    <path d="M-20 40Q-26-18 0-58 26-18 20 40Z" fill="#f6f1ff" /><path d="M0-58Q26-18 20 40H6Q14-14 0-58Z" fill="#c9bbe8" />
    <path d="M-15-24Q-9-44 0-58 9-44 15-24Q0-17-15-24Z" fill="#f6b53f" /><path d="M0-58Q9-44 15-24 9-21 4-20.5 5-42 0-58Z" fill="#cf7c1d" />
    <path d="M-20.4 30H20.4L20 40H-20Z" fill="#f6b53f" /><path d="M-15 40H15L11 47H-11Z" fill="#4a3b72" />
    <circle r="12.5" fill="#f6b53f" /><circle r="9.5" fill="#6fe0ff" /><path d="M-6-4A8 8 0 0 1 2-8" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" />
    <path d="M-2.5 20H2.5L1.8 52H-1.8Z" fill="#e0335f" />
  </g>
);

export type HandKind = "rock" | "paper" | "scissors";
/** Cartoon gloved hand pointing up (fingers towards -y). */
export const HandArt = ({ kind, skin = ["#ffd089", "#f19a3c"], cuff = "#e0335f" }: { kind: HandKind; skin?: string[]; cuff?: string }) => {
  const [l, d] = skin;
  const st = { stroke: "#2a1230", strokeWidth: 4, strokeLinejoin: "round" as const };
  const finger = (x: number, len: number, rot = 0) => <rect key={x} x={x - 9} y={-len} width="18" height={len + 14} rx="9" fill={l} {...st} transform={`rotate(${rot} ${x} 0)`} />;
  return (
    <g>
      <rect x="-27" y="46" width="54" height="26" rx="8" fill={cuff} {...st} /><rect x="-25" y="48" width="50" height="8" rx="4" fill="#fff" opacity=".3" />
      {kind === "paper" && [finger(-24, 42, -9), finger(-8, 54, -3), finger(9, 52, 3), finger(25, 40, 10)]}
      {kind === "scissors" && [finger(-10, 56, -13), finger(9, 56, 13)]}
      <rect x="-33" y="-10" width="66" height="62" rx="20" fill={l} {...st} />
      <path d="M31 8V34Q31 50 15 50H-10Q22 44 22 2Q31 0 31 8Z" fill={d} opacity=".5" />
      {kind === "rock" && [-24, -8, 8, 24].map((x) => <rect key={x} x={x - 8.5} y="-18" width="17" height="32" rx="8.5" fill={l} {...st} />)}
      {kind === "scissors" && [14, 26].map((x, i) => <rect key={x} x={x - 8} y={-8 + i * 2} width="16" height="30" rx="8" fill={l} {...st} />)}
      {kind === "paper"
        ? <rect x="-50" y="-4" width="20" height="40" rx="10" fill={l} {...st} transform="rotate(-38 -34 20)" />
        : <rect x="-30" y="16" width="42" height="19" rx="9.5" fill={l} {...st} transform="rotate(-10 -10 24)" />}
    </g>
  );
};

/** Racing turtle seen from the side, facing right. */
export const TurtleArt = ({ shell = "#ff4d6d", dark = "#a3163a", num, running }: { shell?: string; dark?: string; num?: number; running?: boolean }) => (
  <g>
    <ellipse cx="0" cy="33" rx="44" ry="6" fill="rgba(0,0,0,.3)" />
    <path d="M-40 14-54 20-40 22Z" fill="#6cc25a" />
    <rect x="-28" y="14" width="16" height="20" rx="8" fill="#5bb04a">{running && <animateTransform attributeName="transform" type="rotate" values="-22 -20 14;22 -20 14;-22 -20 14" dur=".3s" repeatCount="indefinite" />}</rect>
    <rect x="12" y="14" width="16" height="20" rx="8" fill="#5bb04a">{running && <animateTransform attributeName="transform" type="rotate" values="22 20 14;-22 20 14;22 20 14" dur=".3s" repeatCount="indefinite" />}</rect>
    <path d="M30 10Q36-16 54-16 70-16 70-1 70 14 54 14 44 14 38 20Z" fill="#8fe077" />
    <circle cx="57" cy="-5" r="6.5" fill="#fff" /><circle cx="59.5" cy="-4.5" r="3.2" fill="#22123c" /><circle cx="60.6" cy="-5.8" r="1.1" fill="#fff" />
    <path d="M56 7Q63 9 67 4" stroke="#2f7a30" strokeWidth="2.2" fill="none" strokeLinecap="round" />
    <rect x="44" y="-19" width="24" height="7" rx="3.5" fill={shell} transform="rotate(4 56 -16)" />
    <path d="M-44 20Q-44-32 0-32 44-32 44 20Z" fill={dark} /><path d="M-38 16Q-38-27 0-27 38-27 38 16Z" fill={shell} />
    <path d="M-38 16Q-38-27 0-27 8-27 14-24-26-18-26 16Z" fill="#fff" opacity=".22" />
    <path d="M-20-20-8-4-20 16M20-20 8-4 20 16M-8-4H8" stroke={dark} strokeWidth="3.5" fill="none" opacity=".6" />
    <path d="M-47 16H47Q48 24 40 24H-40Q-48 24-47 16Z" fill="#ffe3a0" />
    {num !== undefined && <g><circle r="12" fill="#fff" /><text y="6" textAnchor="middle" fontFamily="Unbounded Variable" fontWeight="800" fontSize="16" fill={dark}>{num}</text></g>}
  </g>
);

const Cube = ({ x, y, k = 1, t, l, r, children }: { x: number; y: number; k?: number; t: string; l: string; r: string; children?: ReactNode }) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    <path d="M0-30 34-12 0 6-34-12Z" fill={t} /><path d="M-34-12 0 6V44L-34 26Z" fill={l} /><path d="M34-12 0 6V44L34 26Z" fill={r} />{children}
  </g>
);

const Pip = ({ x, y, rx = 4.2, ry = 2.6, rot = 0 }: { x: number; y: number; rx?: number; ry?: number; rot?: number }) => <ellipse cx={x} cy={y} rx={rx} ry={ry} transform={`rotate(${rot} ${x} ${y})`} fill="#fff" />;

const scenes: Record<string, ReactNode> = {
  crash: (
    <>
      <defs><G id="t-cr" c={["#23105c", "#6a1f8f", "#ff6a5c", "#ffc46b"]} /><G id="t-cr2" c={["#ffd98a", "#f0883c"]} /></defs>
      <rect width="200" height="260" fill="url(#t-cr)" /><Stars n={26} />
      <circle cx="158" cy="62" r="32" fill="url(#t-cr2)" /><circle cx="148" cy="52" r="7" fill="#e07a32" opacity=".6" /><circle cx="168" cy="72" r="5" fill="#e07a32" opacity=".6" />
      <ellipse cx="158" cy="64" rx="50" ry="9" fill="none" stroke="#ffe7b8" strokeWidth="3.5" transform="rotate(-18 158 64)" strokeDasharray="112 70" />
      <path d="M-10 240Q40 150 84 138" stroke="#fff" strokeWidth="30" opacity=".35" strokeLinecap="round" fill="none" /><path d="M-10 240Q40 158 84 142" stroke="#fff" strokeWidth="12" opacity=".6" strokeLinecap="round" fill="none" />
      <g className="gs-float"><g transform="translate(106 110) rotate(40) scale(1.15)"><Rocket /></g></g>
    </>
  ),
  mines: (
    <>
      <defs><G id="t-mi" c={["#0a2a6b", "#1848c9", "#3fb6ff"]} /></defs>
      <rect width="200" height="260" fill="url(#t-mi)" /><Rays cx={100} cy={100} color="#bfe9ff" />
      {[[100, 210], [40, 182], [160, 182], [100, 150], [-18, 212], [218, 212], [40, 242], [160, 242]].map(([x, y], i) => <Cube key={i} x={x} y={y} k={1.7} t={i % 2 ? "#6d4bea" : "#8360ff"} l="#3c21a8" r="#2b1584" />)}
      <g className="gs-float"><Gem x={84} y={92} k={1.45} /><Gem x={126} y={122} k={0.8} a="#ffd0f2" b="#ff63c3" c="#b3168a" /><Gem x={46} y={128} k={0.66} a="#d8ffb0" b="#6be04e" c="#1f8f3a" /></g>
      <Bomb x={162} y={146} k={0.95} />
    </>
  ),
  dice: (
    <>
      <defs><G id="t-di" r c={["#ff6fae", "#b3184f", "#4a0626"]} /></defs>
      <rect width="200" height="260" fill="url(#t-di)" /><Rays cx={100} cy={110} color="#ffd0e2" />
      <ellipse cx="100" cy="198" rx="86" ry="20" fill="rgba(0,0,0,.35)" />
      <g className="gs-float">
        <Cube x={66} y={132} k={1.45} t="#fff3d6" l="#f4b64a" r="#cf7a1d"><g><ellipse cx="0" cy="-12" rx="7" ry="4" fill="#a3163a" />{[[-25, 2], [-17, 17], [-9, 32]].map(([x, y]) => <Pip key={x} x={x} y={y} rx={3.4} ry={4.4} rot={-10} />)}{[[9, 12], [25, 4], [9, 30], [25, 22]].map(([x, y], i) => <Pip key={i} x={x} y={y} rx={3.4} ry={4.4} rot={10} />)}</g></Cube>
        <g transform="rotate(16 136 84)"><Cube x={136} y={80} k={1.15} t="#7a4bff" l="#4a1fc4" r="#32128f"><g><Pip x={-14} y={-12} /><Pip x={14} y={-12} /><Pip x={-17} y={16} rx={3.6} ry={4.6} />{[[10, 10], [17, 18], [24, 24]].map(([x, y]) => <Pip key={x} x={x} y={y} rx={3.2} ry={4.2} />)}</g></Cube></g>
      </g>
      <Coin x={36} y={64} r={12} rot={-18} /><Coin x={170} y={162} r={15} rot={20} />
    </>
  ),
  blackjack: (
    <>
      <defs><G id="t-bj" r c={["#1fa56c", "#0b5b40", "#04241c"]} /></defs>
      <rect width="200" height="260" fill="url(#t-bj)" /><path d="M-30 170Q100 60 230 170" stroke="#ffd98a" strokeWidth="2.5" fill="none" opacity=".6" /><path d="M-30 184Q100 74 230 184" stroke="#ffd98a" strokeWidth="1" fill="none" opacity=".5" />
      <PokerChip x={30} y={64} r={22} c="#6a35e0" squash={0.85} /><PokerChip x={30} y={57} r={22} c="#6a35e0" squash={0.85} /><PokerChip x={172} y={52} r={19} squash={0.85} /><PokerChip x={172} y={46} r={19} squash={0.85} />
      <CardArt x={76} y={116} rot={-14} v="A" s="♠" /><CardArt x={124} y={124} rot={10} v="K" s="♥" red /><Coin x={34} y={170} r={15} rot={-12} />
    </>
  ),
  poker: (
    <>
      <defs><G id="t-po" c={["#3d0f6b", "#7a1a78", "#1c0838"]} /></defs>
      <rect width="200" height="260" fill="url(#t-po)" /><Rays cx={100} cy={96} color="#ffc5f4" />
      <ellipse cx="100" cy="210" rx="120" ry="44" fill="#0c5d43" /><ellipse cx="100" cy="210" rx="120" ry="44" fill="none" stroke="#e9a23b" strokeWidth="6" />
      {([["10", -46, -30], ["J", -24, -15], ["Q", 0, 0], ["K", 24, 15], ["A", 46, 30]] as const).map(([v, x, r]) => <CardArt key={v} x={100 + x * 0.85} y={110 + Math.abs(x) * 0.2} rot={r} v={v} s="♦" red />)}
      {[0, 1, 2, 3].map((i) => <PokerChip key={i} x={40} y={196 - i * 7} r={20} c="#f0a52e" squash={0.55} />)}{[0, 1].map((i) => <PokerChip key={i} x={162} y={196 - i * 7} r={20} squash={0.55} />)}
    </>
  ),
  luxe: (
    <>
      <defs><G id="t-lu" r c={["#7a5310", "#2c1a08", "#0c0704"]} /><G id="t-lu2" c={["#fff0c0", "#f0b03f", "#8f5510"]} /></defs>
      <rect width="200" height="260" fill="url(#t-lu)" /><Rays cx={100} cy={100} color="#ffd98a" o={0.14} />
      <rect x="18" y="56" width="164" height="118" rx="18" fill="url(#t-lu2)" /><rect x="26" y="64" width="148" height="102" rx="12" fill="#120a1f" />
      <path d="M62 56Q100 14 138 56Z" fill="url(#t-lu2)" /><path d="M84 50V34l9 7 7-12 7 12 9-7v16z" fill="#4a1f86" />
      {[0, 1, 2].map((i) => <g key={i}><rect x={32 + i * 47} y="70" width="42" height="90" rx="8" fill="#2a1745" /><rect x={32 + i * 47} y="70" width="42" height="24" rx="8" fill="#000" opacity=".4" /><rect x={32 + i * 47} y="138" width="42" height="22" rx="8" fill="#000" opacity=".4" /><text x={53 + i * 47} y="135" textAnchor="middle" fontFamily="Unbounded Variable" fontWeight="900" fontSize="46" fill="#ff3d6e" stroke="#ffe39a" strokeWidth="2">7</text></g>)}
      <rect x="26" y="112" width="148" height="3" fill="#ffd25e" opacity=".85" /><Coin x={30} y={184} r={16} rot={-20} /><Coin x={62} y={194} r={12} /><Coin x={168} y={186} r={18} rot={16} /><Coin x={140} y={196} r={11} />
    </>
  ),
  scissors: (
    <>
      <defs><G id="t-sc" c={["#ff9d3d", "#e0335f", "#5a0f5c"]} /></defs>
      <rect width="200" height="260" fill="url(#t-sc)" /><path d="M0 0H200L0 190Z" fill="#2c7bff" opacity=".9" /><path d="M206-6 112 70 124 92 76 110 86 130-6 196" fill="none" stroke="#fff" strokeWidth="6" strokeLinejoin="round" />
      <g transform="translate(58 70) rotate(150) scale(.92)"><HandArt kind="rock" skin={["#8fd0ff", "#3477d9"]} cuff="#152a7a" /></g>
      <g transform="translate(142 128) rotate(-24) scale(1.05)"><HandArt kind="scissors" /></g>
      <path d="M100 84l6 14 15 2-11 10 3 15-13-8-13 8 3-15-11-10 15-2z" fill="#fff3b8" />
    </>
  ),
  turtle: (
    <>
      <defs><G id="t-tu" c={["#37c3ff", "#9ff0ff", "#fff1bd"]} /></defs>
      <rect width="200" height="260" fill="url(#t-tu)" /><circle cx="160" cy="46" r="24" fill="#fff7c9" /><path d="M0 118Q50 84 100 110T200 102V150H0Z" fill="#38b36b" />
      <path d="M0 130H200V260H0Z" fill="#d9a35c" />{[160, 196].map((y) => <path key={y} d={`M0 ${y}H200`} stroke="#fff" strokeWidth="3" strokeDasharray="14 10" opacity=".8" />)}
      <g transform="translate(64 132) scale(.85)"><TurtleArt shell="#3d8bff" dark="#1b3f9c" /></g><g className="gs-float"><g transform="translate(112 170) scale(1.25)"><TurtleArt num={1} /></g></g>
      <g transform="translate(26 40)"><rect width="4" height="80" fill="#6b4524" />{[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} x={4 + (i % 3) * 14} y={2 + Math.floor(i / 3) * 14} width="14" height="14" fill={(i + Math.floor(i / 3)) % 2 ? "#fff" : "#1b1030"} />)}</g>
    </>
  ),
  minedrop: (
    <>
      <defs><G id="t-md" c={["#142a55", "#0f6b77", "#17a07a"]} /></defs>
      <rect width="200" height="260" fill="url(#t-md)" /><Stars n={14} seed={3} />
      {Array.from({ length: 20 }, (_, i) => {
        if ([1, 2, 7].includes(i)) return null;
        const x = (i % 5) * 40, y = 118 + Math.floor(i / 5) * 40;
        const c = ["#7b7f93", "#6c7085", "#5c6075", "#7b7f93"][(i * 7) % 4];
        const ore = [null, "#5ff0ff", null, "#ffcf4d", null, "#ff5f7d", null][i % 7];
        return <g key={i}><rect x={x} y={y} width="40" height="40" fill={c} /><path d={`M${x} ${y}h40v6h-34v34h-6z`} fill="#fff" opacity=".18" /><path d={`M${x + 40} ${y}v40h-40v-6h34v-34z`} fill="#000" opacity=".22" />{ore && [[9, 10], [22, 8], [14, 22], [25, 24]].map(([a, b]) => <rect key={a} x={x + a} y={y + b} width="8" height="8" fill={ore} />)}</g>;
      })}
      <g className="gs-float"><g transform="translate(96 92) rotate(-38)"><rect x="-5" y="-46" width="10" height="104" fill="#8a5528" /><rect x="-5" y="-46" width="4" height="104" fill="#b97a41" /><path d="M-56-30h12v-12h16v-10h56v10h16v12h12v14H44v-8H28v-8h-56v8h-16v8h-12z" fill="#4ce6ee" /><path d="M-44-42h16v-10h56v10H-28v6h-16z" fill="#c8fffb" /></g></g>
    </>
  ),
  egypt: (
    <><defs><G id="t-eg" c={["#4a1450", "#d9592d", "#ffc65c"]} /></defs><rect width="200" height="260" fill="url(#t-eg)" /><circle cx="100" cy="90" r="40" fill="#ffe9a8" /><path d="M100 70 190 200H10Z" fill="#e0a13c" /><path d="M100 70 190 200H120Z" fill="#a8662a" /></>
  ),
  aviamasters: (
    <><defs><G id="t-av" c={["#2a6fff", "#8fd5ff", "#fff"]} /></defs><rect width="200" height="260" fill="url(#t-av)" /><g transform="translate(100 116) rotate(50) scale(1.1)"><Rocket /></g></>
  ),
};

export function TileArt({ id, className = "" }: { id: string; className?: string }) {
  return <svg viewBox="0 0 200 240" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">{scenes[id] ?? scenes.luxe}</svg>;
}

export function UpgradeArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 150" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <defs><G id="t-up" c={["#ffb13d", "#e0501f", "#6b1330"]} /></defs><rect width="200" height="150" fill="url(#t-up)" /><Rays cx={138} cy={70} color="#fff0b8" o={0.25} />
      {[[92, 112, 0.7], [134, 88, 1], [172, 56, 1.25]].map(([x, y, k], i) => <path key={i} d="M-18 12 0-10 18 12 18 22 0 2-18 22Z" transform={`translate(${x} ${y}) scale(${k})`} fill="#fff" opacity={0.35 + i * 0.3} />)}
      <g className="gs-float"><Gem x={142} y={64} k={1.15} a="#fff0b8" b="#ffca4a" c="#c97918" /></g><Coin x={178} y={122} r={13} rot={15} />
    </svg>
  );
}

export function CasesArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 150" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <defs><G id="t-ca" c={["#2d7bff", "#5a24d6", "#220a5c"]} /><G id="t-ca2" c={["#ffe9ad", "#e8982b"]} /></defs><rect width="200" height="150" fill="url(#t-ca)" /><Rays cx={140} cy={72} color="#d8c6ff" o={0.22} />
      <path d="M104 74 128 18H152L176 74Z" fill="#fff5c9" opacity=".5" /><g className="gs-float"><Gem x={140} y={44} k={0.8} a="#ffd0f2" b="#ff63c3" c="#b3168a" /></g>
      <rect x="100" y="74" width="80" height="54" rx="8" fill="#8a3fd6" /><rect x="100" y="74" width="80" height="18" rx="6" fill="#a95cf2" /><path d="M108 74H116V128H108zM164 74H172V128H164z" fill="url(#t-ca2)" /><rect x="130" y="82" width="20" height="22" rx="5" fill="url(#t-ca2)" /><circle cx="140" cy="91" r="3.5" fill="#4a1f86" />
    </svg>
  );
}
