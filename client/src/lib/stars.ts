import { gamesConfig, STARS_PER_USD, type GameConfig } from "@shared/schema";

/** Stars are the main currency: amounts are shown as "123 ★" (decimals only when needed). */
export function formatStars(amount: number | null | undefined): string {
  const value = Number(amount ?? 0);
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded)
    ? rounded.toLocaleString("ru-RU")
    : rounded.toLocaleString("ru-RU", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** Game config with bet limits in Stars (gamesConfig keeps them in USD; the server scales the same way). */
export function starsGameConfig(id: string): GameConfig {
  const config = gamesConfig.find((g) => g.id === id)!;
  return { ...config, minBet: config.minBet * STARS_PER_USD, maxBet: config.maxBet * STARS_PER_USD };
}

export { STARS_PER_USD };
