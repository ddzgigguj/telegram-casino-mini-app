import type { Response } from "express";
import { z, ZodError } from "zod";
import { db } from "./db";
import { bets, gamesConfig, roundMoney, type Currency, type User } from "@shared/schema";
import { storage, InsufficientFundsError, NotFoundError, ConflictError, STARS_PER_USD } from "./storage";
import { gameSocket } from "./websocket";

// Stars are the main currency; "usd" is still accepted for old clients with a leftover USD balance.
export const currencyField = z.enum(["usd", "stars"]).optional().default("stars");

/** S-04: bet limits come from gamesConfig (USD); Stars limits are scaled by the conversion rate. */
export function validateBetAmount(gameType: string, amount: number, currency: Currency): void {
  const config = gamesConfig.find((g) => g.id === gameType);
  const factor = currency === "stars" ? STARS_PER_USD : 1;
  const min = (config?.minBet ?? 0.1) * factor;
  const max = (config?.maxBet ?? 100) * factor;
  if (!Number.isFinite(amount) || amount < min || amount > max) {
    throw new BetValidationError(`Bet must be between ${min} and ${max}`);
  }
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    throw new BetValidationError("Bet must have at most 2 decimal places");
  }
}

export class BetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BetValidationError";
  }
}

/** Uniform error responses (no internal details leaked). */
export function sendError(res: Response, error: unknown, context?: string) {
  if (error instanceof ZodError) {
    // Our own Russian messages are shown as they are; zod's built-in English ones get a generic text
    const own = error.errors.map((e) => e.message).find((m) => /[А-Яа-яЁё]/.test(m));
    return res.status(400).json({ error: own ?? "Проверьте введённые данные", details: error.errors.map((e) => e.message) });
  }
  if (error instanceof InsufficientFundsError) return res.status(400).json({ error: "Insufficient balance" });
  if (error instanceof BetValidationError) return res.status(400).json({ error: error.message });
  if (error instanceof NotFoundError) return res.status(404).json({ error: error.message });
  if (error instanceof ConflictError) return res.status(409).json({ error: error.message });
  console.error(context ? `${context}:` : "Route error:", error);
  return res.status(500).json({ error: "Internal server error" });
}

export async function broadcastBetResult(userId: string, gameType: string, amount: number, payout: number, isWin: boolean) {
  const user = await storage.getUser(userId);
  if (!user) return;
  gameSocket.broadcastBet({
    odejs: user.id,
    username: user.username || user.firstName || "Player",
    photoUrl: user.photoUrl || null,
    gameType,
    amount,
    payout,
    isWin,
  });
}

/** Side effects after a round is settled: per-game session (S-10), referral commission, live feed. */
export async function afterSettlement(userId: string, gameType: string, currency: Currency, amount: number, payout: number) {
  const isWin = payout > 0;
  try {
    await storage.recordGameSession(userId, gameType, amount, payout);
    if (payout < amount) {
      // Referral balance is kept in Stars
      const lost = currency === "usd" ? (amount - payout) * STARS_PER_USD : amount - payout;
      await storage.processReferralCommission(userId, roundMoney(lost));
    }
    await broadcastBetResult(userId, gameType, amount, payout, isWin);
  } catch (error) {
    console.error("Post-settlement error:", error);
  }
}

/**
 * Instant games (dice, slots, scissors, ...): debit the stake, credit the payout and record the bet
 * in one transaction. The recorded multiplier is the one actually paid (after win limits).
 */
export async function settleInstantRound(params: {
  userId: string;
  gameType: string;
  currency: Currency;
  amount: number;
  payout: number;
  gameData?: unknown;
  chargeStake?: boolean; // false for free spins that were paid for earlier
}): Promise<User> {
  const { userId, gameType, currency, amount } = params;
  const payout = roundMoney(Math.max(0, params.payout));
  const chargeStake = params.chargeStake !== false;
  const user = await db.transaction(async (tx) => {
    let current: User | null = null;
    if (chargeStake) {
      current = await storage.adjustBalance(userId, -amount, currency, "bet", `${gameType} bet`, tx);
    }
    if (payout > 0) {
      current = await storage.adjustBalance(userId, payout, currency, "win", `${gameType} win`, tx);
    }
    await tx.insert(bets).values({
      odejs: userId,
      gameType,
      currency,
      amount: chargeStake ? amount : 0,
      multiplier: amount > 0 ? payout / amount : 0,
      payout,
      isWin: payout > 0,
      gameData: params.gameData === undefined ? null : JSON.stringify(params.gameData),
    });
    if (!current) {
      const fresh = await storage.getUser(userId);
      if (!fresh) throw new NotFoundError("User not found");
      current = fresh;
    }
    return current;
  });
  await afterSettlement(userId, gameType, currency, chargeStake ? amount : 0, payout);
  return user;
}

/** Records the bet row for a multi-step round that was closed with storage.closeGameRound. */
export async function recordClosedRound(userId: string, gameType: string, currency: Currency, amount: number, payout: number, gameData?: unknown) {
  await storage.createBet({
    odejs: userId,
    gameType,
    currency,
    amount,
    multiplier: amount > 0 ? payout / amount : 0,
    payout: roundMoney(payout),
    isWin: payout > 0,
    gameData: gameData === undefined ? null : JSON.stringify(gameData),
  });
  await afterSettlement(userId, gameType, currency, amount, payout);
}

export function balanceOf(user: User, currency: Currency): number {
  return currency === "stars" ? user.starsBalance : user.balance;
}
