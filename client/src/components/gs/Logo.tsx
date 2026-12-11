/** GRAND STAKE brand: a faceted chip with a crown that doubles as a rising stack. */
export function GsMark({ className = "w-8 h-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="gs-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff0c2" /><stop offset=".45" stopColor="#f6bd4a" /><stop offset="1" stopColor="#c9741a" />
        </linearGradient>
        <linearGradient id="gs-ink" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a1f86" /><stop offset="1" stopColor="#1b0b3a" />
        </linearGradient>
      </defs>
      <path d="M32 2 58 17v30L32 62 6 47V17z" fill="url(#gs-gold)" />
      <path d="M32 7.5 53.2 19.8v24.4L32 56.5 10.8 44.2V19.8z" fill="url(#gs-ink)" />
      <path d="M32 7.5 53.2 19.8 32 32 10.8 19.8z" fill="#fff" opacity=".08" />
      <path d="M17 41V25l8 6 7-13 7 13 8-6v16z" fill="url(#gs-gold)" />
      <rect x="17" y="43.5" width="30" height="4.5" rx="1.6" fill="url(#gs-gold)" />
      <circle cx="32" cy="35.5" r="2.8" fill="#ff4f81" />
    </svg>
  );
}

export function GsWordmark({ className = "", stacked = false }: { className?: string; stacked?: boolean }) {
  return (
    <span className={`font-display font-extrabold tracking-tight leading-[.95] ${stacked ? "inline-flex flex-col" : "whitespace-nowrap"} ${className}`}>
      <span className="text-white">GRAND</span>{stacked ? "" : " "}<span className="gold-grad">STAKE</span>
    </span>
  );
}
