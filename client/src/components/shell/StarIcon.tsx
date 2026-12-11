import { useState } from "react";
import { Gift } from "lucide-react";
import { formatStars } from "@/lib/stars";

export function StarIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id="star-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd75e" />
          <stop offset="1" stopColor="#f0a419" />
        </linearGradient>
      </defs>
      <path fill="url(#star-gold)" d="M12 2.2l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.1l-5.9 3.1 1.2-6.5L2.5 9.1l6.6-.9z" />
    </svg>
  );
}

/** "123 ★" with the gold star icon. */
export function Stars({ value, className = "", iconClass = "w-3.5 h-3.5", plus = false }: { value: number; className?: string; iconClass?: string; plus?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${className}`}>
      {plus && value > 0 ? "+" : ""}
      {formatStars(value)}
      <StarIcon className={iconClass} />
    </span>
  );
}

/** Gift picture with a fallback when Fragment has no image. */
export function GiftImage({ src, alt, className = "w-16 h-16" }: { src: string | null | undefined; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`${className} flex items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/30 to-amber-400/20`}>
        <Gift className="w-1/2 h-1/2 text-amber-300" />
      </div>
    );
  }
  return <img src={src} alt={alt} className={`${className} object-contain`} loading="lazy" onError={() => setFailed(true)} draggable={false} />;
}
