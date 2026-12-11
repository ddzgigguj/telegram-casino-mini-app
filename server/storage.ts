import {
  type User, type InsertUser, type Bet, type InsertBet, type Withdrawal, type Settings, type PromoCode,
  type InsertPromoCode, type BalanceHistory, type PokerTable, type PokerSeat, type Tournament,
  type InsertTournament, type TournamentEntry, type ChatMessage, type InsertChatMessage, type Raffle,
  type InsertRaffle, type RaffleEntry, type InsertRaffleEntry, type RaffleWinner, type UserSlotSession,
  type GameRound, type Deposit, type Currency,
  users, bets, withdrawals, settings, promoCodes, promoCodeUsage, balanceHistory, pokerTables, pokerSeats,
  pokerHands, tournaments, tournamentEntries, chatMessages, raffles, raffleEntries, raffleWinners,
  userSlotSessions, gameRounds, deposits, starsPayments, calculateVipTier, hasVipChatAccess, roundMoney, STARS_PER_USD,
} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, gte, or, sql, isNull, inArray } from "drizzle-orm";
import { secureShuffle } from "./rng";

export class InsufficientFundsError extends Error {
  constructor(message = "Insufficient balance") {
    super(message);
    this.name = "InsufficientFundsError";
  }
}

export class NotFoundError extends Error {
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

// Stars are converted at this rate everywhere (50 Stars = $1)
export { STARS_PER_USD };
/** Free balance for a new player (same as the old $1). */
const WELCOME_STARS = STARS_PER_USD;
function toStars(usd: number): number {
  return roundMoney(usd * STARS_PER_USD);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

const MAX_LIST_LIMIT = 100;
export function clampLimit(value: unknown, fallback: number, max = MAX_LIST_LIMIT): number {
  const parsed = typeof value === "string" ? parseInt(value, 10) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function isUniqueViolation(error: any): boolean {
  return error?.code === "23505";
}

export class DatabaseStorage {
  // ============ USERS ============

  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByTelegramId(telegramId: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.telegramId, telegramId));
    return user;
  }

  async getUserByReferralCode(referralCode: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.referralCode, referralCode));
    return user;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values(insertUser).returning();
    return user;
  }

  /** A-07: create on first login, refresh profile fields from verified initData on every login. */
  async upsertTelegramUser(profile: {
    telegramId: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    photoUrl: string | null;
    isAdmin?: boolean;
  }): Promise<User> {
    const update: Partial<User> = {
      username: profile.username,
      firstName: profile.firstName,
      lastName: profile.lastName,
      photoUrl: profile.photoUrl,
      lastSeenAt: new Date(),
    };
    if (profile.isAdmin) update.isAdmin = true;

    const [user] = await db
      .insert(users)
      .values({
        telegramId: profile.telegramId,
        username: profile.username,
        firstName: profile.firstName,
        lastName: profile.lastName,
        photoUrl: profile.photoUrl,
        balance: 0,
        starsBalance: WELCOME_STARS,
        isAdmin: profile.isAdmin === true,
      })
      .onConflictDoUpdate({ target: users.telegramId, set: update })
      .returning();
    return user;
  }

  async deleteUser(id: string): Promise<boolean> {
    const result = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    return result.length > 0;
  }

  async updateUserPreferredCurrency(id: string, currency: string): Promise<User | undefined> {
    const [user] = await db.update(users).set({ preferredCurrency: currency }).where(eq(users.id, id)).returning();
    return user;
  }

  async updateUserWallet(id: string, walletAddress: string): Promise<User | undefined> {
    const [user] = await db.update(users).set({ walletAddress }).where(eq(users.id, id)).returning();
    return user;
  }

  /** Sets the referral code only if the user has none yet. */
  async ensureReferralCode(id: string, code: string): Promise<User | undefined> {
    await db.update(users).set({ referralCode: code }).where(and(eq(users.id, id), isNull(users.referralCode)));
    return this.getUser(id);
  }

  async updateUserAdmin(id: string, isAdmin: boolean): Promise<User | undefined> {
    const [user] = await db.update(users).set({ isAdmin }).where(eq(users.id, id)).returning();
    return user;
  }

  async updateUserVipTier(id: string, vipTier: string): Promise<User | undefined> {
    const [updated] = await db.update(users)
      .set({ vipTier, isVip: hasVipChatAccess(vipTier) })
      .where(eq(users.id, id))
      .returning();
    return updated;
  }

  async getAllUsers(): Promise<User[]> {
    return db.select().from(users).orderBy(desc(users.balance));
  }

  async updateLastSeen(id: string): Promise<User | undefined> {
    const [user] = await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, id)).returning();
    return user;
  }

  async getRecentlyActiveUsers(): Promise<User[]> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return db.select().from(users).where(gte(users.lastSeenAt, today)).orderBy(desc(users.lastSeenAt));
  }

  // ============ BALANCE (D-01, D-03, D-06) ============

  async getUserBalance(odejs: string, currency: Currency): Promise<number> {
    const user = await this.getUser(odejs);
    if (!user) return 0;
    return currency === "stars" ? (user.starsBalance || 0) : user.balance;
  }

  /**
   * The only way balances change. One atomic UPDATE (balance = balance + delta) that refuses to go
   * below zero, plus a balance_history row. Throws InsufficientFundsError instead of clamping.
   */
  async adjustBalance(
    userId: string,
    delta: number,
    currency: Currency,
    type: string,
    description?: string,
    executor: Executor = db,
  ): Promise<User> {
    if (!Number.isFinite(delta)) throw new Error("Invalid balance delta");
    const amount = roundMoney(delta);
    const column = currency === "stars" ? users.starsBalance : users.balance;

    const [user] = await executor
      .update(users)
      .set(currency === "stars"
        ? { starsBalance: sql`${users.starsBalance} + ${amount}` }
        : { balance: sql`${users.balance} + ${amount}` })
      .where(and(eq(users.id, userId), sql`${column} + ${amount} >= 0`))
      .returning();

    if (!user) {
      const [exists] = await executor.select({ id: users.id }).from(users).where(eq(users.id, userId));
      if (!exists) throw new NotFoundError("User not found");
      throw new InsufficientFundsError();
    }

    if (amount !== 0) {
      await executor.insert(balanceHistory).values({
        odejs: userId,
        currency,
        amount,
        balanceAfter: currency === "stars" ? user.starsBalance : user.balance,
        type,
        description: description ?? null,
      });
    }
    return user;
  }

  /** Back-compat helpers (USD). */
  async updateBalance(odejs: string, amount: number, type: string, description?: string): Promise<User> {
    return this.adjustBalance(odejs, amount, "usd", type, description);
  }

  async updateBalanceWithCurrency(odejs: string, amount: number, currency: Currency, type: string, description?: string): Promise<User> {
    return this.adjustBalance(odejs, amount, currency, type, description);
  }

  /** Admin correction to an absolute value; recorded as a delta in the history. */
  async adminSetBalance(userId: string, target: number, currency: Currency, adminId: string): Promise<User> {
    if (!Number.isFinite(target) || target < 0) throw new Error("Invalid balance");
    return db.transaction(async (tx) => {
      const [current] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
      if (!current) throw new NotFoundError("User not found");
      const before = currency === "stars" ? current.starsBalance : current.balance;
      const delta = roundMoney(target - before);
      return this.adjustBalance(userId, delta, currency, "admin_adjustment", `Admin ${adminId} set balance to ${target}`, tx);
    });
  }

  async addBalanceHistory(odejs: string, amount: number, balanceAfter: number, type: string, description?: string, currency: string = "usd"): Promise<BalanceHistory> {
    const [history] = await db.insert(balanceHistory).values({ odejs, currency, amount, balanceAfter, type, description }).returning();
    return history;
  }

  async getBalanceHistory(odejs: string, limit: number = 50): Promise<BalanceHistory[]> {
    return db.select().from(balanceHistory).where(eq(balanceHistory.odejs, odejs)).orderBy(desc(balanceHistory.createdAt)).limit(clampLimit(limit, 50));
  }

  async getAllBalanceHistory(limit: number = 100): Promise<BalanceHistory[]> {
    return db.select().from(balanceHistory).orderBy(desc(balanceHistory.createdAt)).limit(clampLimit(limit, 100));
  }

  // ============ BETS ============

  async createBet(insertBet: InsertBet): Promise<Bet> {
    const [bet] = await db.insert(bets).values(insertBet).returning();
    return bet;
  }

  async getUserBets(odejs: string, limit: number = 10): Promise<Bet[]> {
    return db.select().from(bets).where(eq(bets.odejs, odejs)).orderBy(desc(bets.createdAt)).limit(clampLimit(limit, 10));
  }

  async getRecentBets(limit: number = 20): Promise<Bet[]> {
    return db.select().from(bets).orderBy(desc(bets.createdAt)).limit(clampLimit(limit, 20));
  }

  /** Total stake in USD equivalent (Stars bets are converted at STARS_PER_USD). */
  async getTotalWagered(odejs: string): Promise<number> {
    const [row] = await db
      .select({ total: sql<string>`coalesce(sum(case when ${bets.currency} = 'stars' then ${bets.amount} / ${STARS_PER_USD} else ${bets.amount} end), 0)` })
      .from(bets)
      .where(eq(bets.odejs, odejs));
    return Number(row?.total ?? 0);
  }

  // ============ GAME ROUNDS (server-held state) ============

  async createGameRound(userId: string, gameType: string, currency: Currency, betAmount: number, state: unknown): Promise<GameRound> {
    const [round] = await db.insert(gameRounds).values({
      odejs: userId,
      gameType,
      currency,
      betAmount,
      state: JSON.stringify(state),
    }).returning();
    return round;
  }

  /** Debits the bet and opens the round in one transaction. */
  async startGameRound(userId: string, gameType: string, currency: Currency, betAmount: number, state: unknown, cost: number = betAmount): Promise<{ round: GameRound; user: User }> {
    return db.transaction(async (tx) => {
      const user = await this.adjustBalance(userId, -cost, currency, "bet", `${gameType} bet`, tx);
      const [round] = await tx.insert(gameRounds).values({
        odejs: userId,
        gameType,
        currency,
        betAmount,
        state: JSON.stringify(state),
      }).returning();
      return { round, user };
    });
  }

  async getGameRound(id: string, userId: string): Promise<GameRound | undefined> {
    const [round] = await db.select().from(gameRounds).where(and(eq(gameRounds.id, id), eq(gameRounds.odejs, userId)));
    return round;
  }

  async getActiveGameRound(userId: string, gameType: string): Promise<GameRound | undefined> {
    const [round] = await db.select().from(gameRounds)
      .where(and(eq(gameRounds.odejs, userId), eq(gameRounds.gameType, gameType), eq(gameRounds.status, "active")))
      .orderBy(desc(gameRounds.createdAt))
      .limit(1);
    return round;
  }

  /** Optimistic update of an active round's state; returns false if the round is no longer active. */
  async updateGameRoundState(id: string, state: unknown): Promise<boolean> {
    const result = await db.update(gameRounds)
      .set({ state: JSON.stringify(state), updatedAt: new Date() })
      .where(and(eq(gameRounds.id, id), eq(gameRounds.status, "active")))
      .returning({ id: gameRounds.id });
    return result.length > 0;
  }

  /** Compare-and-swap of the state: succeeds only if nobody changed the round since it was read. */
  async casGameRoundState(id: string, previousState: string, state: unknown): Promise<boolean> {
    const result = await db.update(gameRounds)
      .set({ state: JSON.stringify(state), updatedAt: new Date() })
      .where(and(eq(gameRounds.id, id), eq(gameRounds.status, "active"), eq(gameRounds.state, previousState)))
      .returning({ id: gameRounds.id });
    return result.length > 0;
  }

  /**
   * Closes an active round exactly once and pays the payout in the same transaction.
   * Returns null if the round was already closed (double cashout / replay).
   */
  async closeGameRound(id: string, status: "won" | "lost" | "refunded", payout: number, state?: unknown): Promise<{ round: GameRound; user: User | null } | null> {
    return db.transaction(async (tx) => {
      const set: Record<string, unknown> = { status, payout: roundMoney(payout), updatedAt: new Date() };
      if (state !== undefined) set.state = JSON.stringify(state);
      const [round] = await tx.update(gameRounds)
        .set(set)
        .where(and(eq(gameRounds.id, id), eq(gameRounds.status, "active")))
        .returning();
      if (!round) return null;

      let user: User | null = null;
      if (payout > 0) {
        const type = status === "refunded" ? "refund" : "win";
        user = await this.adjustBalance(round.odejs, payout, round.currency as Currency, type, `${round.gameType} ${type}`, tx);
      }
      return { round, user };
    });
  }

  /** On startup: refund the stake of rounds that were left open by a restart or a vanished client. */
  async refundStaleGameRounds(olderThanMinutes: number): Promise<number> {
    const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
    const stale = await db.select().from(gameRounds)
      .where(and(eq(gameRounds.status, "active"), sql`${gameRounds.updatedAt} < ${cutoff}`));
    let refunded = 0;
    for (const round of stale) {
      const result = await this.closeGameRound(round.id, "refunded", round.betAmount);
      if (result) refunded++;
    }
    return refunded;
  }

  // ============ WITHDRAWALS ============

  /**
   * Debit and withdrawal request in one transaction (no double withdraw).
   * The player withdraws Stars; the request stores the USD amount to pay out.
   */
  async requestWithdrawal(userId: string, starsAmount: number, walletAddress: string): Promise<{ withdrawal: Withdrawal; user: User }> {
    return db.transaction(async (tx) => {
      const user = await this.adjustBalance(userId, -starsAmount, "stars", "withdraw", "Withdrawal request", tx);
      const amount = roundMoney(starsAmount / STARS_PER_USD);
      const [withdrawal] = await tx.insert(withdrawals).values({ odejs: userId, amount, walletAddress, status: "pending" }).returning();
      return { withdrawal, user };
    });
  }

  async getPendingWithdrawals(): Promise<Withdrawal[]> {
    return db.select().from(withdrawals).where(eq(withdrawals.status, "pending")).orderBy(desc(withdrawals.createdAt));
  }

  async getAllWithdrawals(): Promise<Withdrawal[]> {
    return db.select().from(withdrawals).orderBy(desc(withdrawals.createdAt)).limit(500);
  }

  async getUserWithdrawals(odejs: string): Promise<Withdrawal[]> {
    return db.select().from(withdrawals).where(eq(withdrawals.odejs, odejs)).orderBy(desc(withdrawals.createdAt));
  }

  /** Only a pending withdrawal can be processed, and only once; rejection refunds atomically. */
  async processWithdrawal(id: string, status: "approved" | "rejected", processedBy: string): Promise<Withdrawal | undefined> {
    return db.transaction(async (tx) => {
      const [withdrawal] = await tx.update(withdrawals)
        .set({ status, processedBy, processedAt: new Date() })
        .where(and(eq(withdrawals.id, id), eq(withdrawals.status, "pending")))
        .returning();
      if (!withdrawal) return undefined;
      if (status === "rejected") {
        await this.adjustBalance(withdrawal.odejs, toStars(withdrawal.amount), "stars", "withdraw_refund", "Withdrawal rejected", tx);
      }
      return withdrawal;
    });
  }

  // ============ DEPOSITS (G-03) ============

  async createDeposit(userId: string, network: string, amount: number, txHash: string): Promise<Deposit> {
    try {
      const [deposit] = await db.insert(deposits).values({ odejs: userId, network, amount, txHash }).returning();
      return deposit;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError("This transaction was already submitted");
      throw error;
    }
  }

  async getUserDeposits(userId: string): Promise<Deposit[]> {
    return db.select().from(deposits).where(eq(deposits.odejs, userId)).orderBy(desc(deposits.createdAt)).limit(50);
  }

  async getDeposits(status?: string): Promise<Deposit[]> {
    const query = db.select().from(deposits);
    const rows = status ? await query.where(eq(deposits.status, status)).orderBy(desc(deposits.createdAt)).limit(200)
      : await query.orderBy(desc(deposits.createdAt)).limit(200);
    return rows;
  }

  /** Admin confirms the on-chain transaction; only then is the balance credited. */
  async processCryptoDeposit(id: string, approve: boolean, adminId: string, creditedAmount?: number): Promise<Deposit | undefined> {
    return db.transaction(async (tx) => {
      const set: Partial<Deposit> = {
        status: approve ? "approved" : "rejected",
        processedAt: new Date(),
        processedBy: adminId,
      };
      if (approve && creditedAmount !== undefined) set.amount = roundMoney(creditedAmount);
      const [deposit] = await tx.update(deposits)
        .set(set)
        .where(and(eq(deposits.id, id), eq(deposits.status, "pending")))
        .returning();
      if (!deposit) return undefined;
      if (approve && deposit.amount > 0) {
        await this.adjustBalance(deposit.odejs, toStars(deposit.amount), "stars", "deposit", `${deposit.network.toUpperCase()} deposit $${deposit.amount} ${deposit.txHash}`, tx);
        await this.recordDepositTotals(deposit.odejs, deposit.amount, tx);
      }
      return deposit;
    });
  }

  /** VIP tier tracking. D-07: only positive deposits count. */
  async recordDepositTotals(id: string, amount: number, executor: Executor = db): Promise<User | undefined> {
    if (!(amount > 0)) return this.getUser(id);
    const [user] = await executor.update(users)
      .set({ totalDeposited: sql`coalesce(${users.totalDeposited}, 0) + ${roundMoney(amount)}` })
      .where(eq(users.id, id))
      .returning();
    if (!user) return undefined;
    const tier = calculateVipTier(user.totalDeposited || 0);
    // Never downgrade a tier that an admin granted manually
    const order = ["none", "gold", "diamond", "godOfWin"];
    if (order.indexOf(tier) > order.indexOf(user.vipTier || "none")) {
      const [updated] = await executor.update(users)
        .set({ vipTier: tier, isVip: hasVipChatAccess(tier) })
        .where(eq(users.id, id))
        .returning();
      return updated;
    }
    return user;
  }

  // ============ TELEGRAM STARS (T-02) ============

  /** Credits a Stars payment once per charge id (unique in DB, survives restarts). Returns false for duplicates. */
  async recordStarsPayment(userId: string, amount: number, chargeId: string): Promise<boolean> {
    try {
      return await db.transaction(async (tx) => {
        await tx.insert(starsPayments).values({ odejs: userId, amount, chargeId });
        await this.adjustBalance(userId, amount, "stars", "stars_deposit", `Telegram Stars payment ${chargeId}`, tx);
        await this.recordDepositTotals(userId, amount / STARS_PER_USD, tx);
        return true;
      });
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }

  /** Moves any USD left on the account to the Stars balance (Stars are the main currency now). */
  async convertUsdToStars(userId: string): Promise<User> {
    return db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
      if (!user) throw new NotFoundError("User not found");
      const usd = user.balance || 0;
      if (!(usd > 0)) return user;
      await this.adjustBalance(userId, -usd, "usd", "currency_convert", `Converted $${usd} to Stars`, tx);
      return this.adjustBalance(userId, toStars(usd), "stars", "currency_convert", `From $${usd}`, tx);
    });
  }

  // ============ SETTINGS ============

  async getSettings(): Promise<Settings> {
    const [existing] = await db.select().from(settings).where(eq(settings.id, "global"));
    if (existing) return existing;
    const [created] = await db.insert(settings).values({ id: "global", winRatePercent: 50 }).onConflictDoNothing().returning();
    if (created) return created;
    const [again] = await db.select().from(settings).where(eq(settings.id, "global"));
    return again;
  }

  private async updateSettings(values: Partial<Settings>, updatedBy: string): Promise<Settings> {
    await this.getSettings();
    const [updated] = await db.update(settings)
      .set({ ...values, updatedBy, updatedAt: new Date() })
      .where(eq(settings.id, "global"))
      .returning();
    return updated;
  }

  async updateWinRate(winRatePercent: number, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ winRatePercent }, updatedBy);
  }

  async updateLuxeRtp(luxeRtpPercent: number, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ luxeRtpPercent }, updatedBy);
  }

  async updateMinedropRtp(minedropRtpPercent: number, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ minedropRtpPercent }, updatedBy);
  }

  async updateWinLimitSettings(limitSettings: {
    winLimitEnabled?: boolean;
    maxWinMultiplier?: number;
    maxAbsoluteWin?: number;
    lossRecoveryPercent?: number;
  }, updatedBy: string): Promise<Settings> {
    const values: Partial<Settings> = {};
    if (limitSettings.winLimitEnabled !== undefined) values.winLimitEnabled = limitSettings.winLimitEnabled;
    if (limitSettings.maxWinMultiplier !== undefined) values.maxWinMultiplier = limitSettings.maxWinMultiplier;
    if (limitSettings.maxAbsoluteWin !== undefined) values.maxAbsoluteWin = limitSettings.maxAbsoluteWin;
    if (limitSettings.lossRecoveryPercent !== undefined) values.lossRecoveryPercent = limitSettings.lossRecoveryPercent;
    return this.updateSettings(values, updatedBy);
  }

  async updateGamesDisabled(disabled: boolean, message: string | null, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ gamesDisabled: disabled, gamesDisabledMessage: message }, updatedBy);
  }

  async updateDepositLink(depositLink: string, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ depositLink }, updatedBy);
  }

  async updateDepositAddresses(ton: string | null, trc20: string | null, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ depositAddressTon: ton, depositAddressTrc20: trc20 }, updatedBy);
  }

  async updateTelegramChannelLink(link: string | null, updatedBy: string): Promise<Settings> {
    return this.updateSettings({ telegramChannelLink: link }, updatedBy);
  }

  async updatePokerBotSettings(botSettings: Partial<Pick<Settings,
    | "pokerBotsEnabled" | "pokerBotJoinMode" | "pokerBot1Name" | "pokerBot2Name" | "pokerBot3Name"
    | "pokerBot1Style" | "pokerBot2Style" | "pokerBot3Style" | "pokerBot1Enabled" | "pokerBot2Enabled"
    | "pokerBot3Enabled" | "pokerBotWinRate" | "pokerBot1BudgetUsed" | "pokerBot2BudgetUsed"
    | "pokerBot3BudgetUsed" | "pokerBotBudgetResetDate">>, updatedBy: string): Promise<Settings> {
    const values = Object.fromEntries(Object.entries(botSettings).filter(([, v]) => v !== undefined)) as Partial<Settings>;
    return this.updateSettings(values, updatedBy);
  }

  // ============ PROMO CODES ============

  async getPromoCode(code: string): Promise<PromoCode | undefined> {
    const [promo] = await db.select().from(promoCodes).where(eq(promoCodes.code, code));
    return promo;
  }

  async createPromoCode(insertPromoCode: InsertPromoCode): Promise<PromoCode> {
    try {
      const [promo] = await db.insert(promoCodes).values(insertPromoCode).returning();
      return promo;
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictError("Promo code already exists");
      throw error;
    }
  }

  async getAllPromoCodes(): Promise<PromoCode[]> {
    return db.select().from(promoCodes).orderBy(desc(promoCodes.createdAt));
  }

  /** Usage row (unique), usage counter (bounded) and credit in one transaction. */
  async applyPromoCode(userId: string, code: string): Promise<{ promo: PromoCode; user: User }> {
    return db.transaction(async (tx) => {
      const [promo] = await tx.select().from(promoCodes).where(eq(promoCodes.code, code));
      if (!promo) throw new NotFoundError("Промокод не найден");
      if (!promo.isActive) throw new ConflictError("Промокод неактивен");

      const [counted] = await tx.update(promoCodes)
        .set({ currentUses: sql`coalesce(${promoCodes.currentUses}, 0) + 1` })
        .where(and(
          eq(promoCodes.id, promo.id),
          sql`(coalesce(${promoCodes.maxUses}, 0) = 0 OR coalesce(${promoCodes.currentUses}, 0) < ${promoCodes.maxUses})`,
        ))
        .returning();
      if (!counted) throw new ConflictError("Лимит использований промокода исчерпан");

      try {
        await tx.insert(promoCodeUsage).values({ odejs: userId, promoCodeId: promo.id });
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("Вы уже использовали этот промокод");
        throw error;
      }

      // Promo codes created in USD are paid in Stars at the fixed rate
      const reward = promo.rewardType === "stars" ? promo.bonusAmount : toStars(promo.bonusAmount);
      const user = await this.adjustBalance(userId, reward, "stars", "promo", `Promo code ${promo.code}`, tx);
      return { promo, user };
    });
  }

  // ============ REFERRALS (G-10, D-05) ============

  /** Sign-up bonus for both sides, in Stars. */
  static readonly REFERRAL_BONUS = 250;

  /** referredBy is written atomically with the bonuses; a second application is impossible. */
  async applyReferral(userId: string, referralCode: string): Promise<User> {
    return db.transaction(async (tx) => {
      const [referrer] = await tx.select().from(users).where(eq(users.referralCode, referralCode));
      if (!referrer) throw new NotFoundError("Invalid referral code");
      if (referrer.id === userId) throw new ConflictError("Cannot use your own referral code");

      const [claimed] = await tx.update(users)
        .set({ referredBy: referralCode })
        .where(and(eq(users.id, userId), isNull(users.referredBy)))
        .returning();
      if (!claimed) throw new ConflictError("Already used a referral code");

      const bonus = DatabaseStorage.REFERRAL_BONUS;
      const user = await this.adjustBalance(userId, bonus, "stars", "referral_bonus", "Referral sign-up bonus", tx);
      await this.adjustBalance(referrer.id, bonus, "stars", "referral_bonus", "Bonus for invited friend", tx);
      await tx.update(users)
        .set({
          referralCount: sql`coalesce(${users.referralCount}, 0) + 1`,
          referralEarned: sql`coalesce(${users.referralEarned}, 0) + ${bonus}`,
        })
        .where(eq(users.id, referrer.id));
      return user;
    });
  }

  async processReferralCommission(userId: string, lostAmount: number): Promise<void> {
    if (!(lostAmount > 0)) return;
    const user = await this.getUser(userId);
    if (!user?.referredBy) return;

    const commission = roundMoney(lostAmount * 0.15);
    if (commission <= 0) return;

    const [referrer] = await db.update(users)
      .set({
        referralBalance: sql`coalesce(${users.referralBalance}, 0) + ${commission}`,
        referralEarned: sql`coalesce(${users.referralEarned}, 0) + ${commission}`,
      })
      .where(eq(users.referralCode, user.referredBy))
      .returning();
    if (!referrer) return;

    await db.insert(balanceHistory).values({
      odejs: referrer.id,
      currency: "referral",
      amount: commission,
      balanceAfter: referrer.referralBalance || 0,
      type: "referral_commission",
      description: "15% commission from referral loss (referral balance)",
    });
  }

  async withdrawReferralBalance(userId: string): Promise<{ success: boolean; error?: string; newBalance?: number; newReferralBalance?: number }> {
    const MIN_REFERRAL_WITHDRAW = 500; // Stars
    return db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
      if (!user) return { success: false, error: "User not found" };
      const referralBalance = user.referralBalance || 0;
      if (referralBalance < MIN_REFERRAL_WITHDRAW) {
        return { success: false, error: `Minimum ${MIN_REFERRAL_WITHDRAW} Stars required. Current: ${referralBalance}` };
      }
      await tx.update(users).set({ referralBalance: 0 }).where(eq(users.id, userId));
      const updated = await this.adjustBalance(userId, referralBalance, "stars", "referral_withdraw", `Transferred ${referralBalance} Stars from referral earnings`, tx);
      return { success: true, newBalance: updated.starsBalance, newReferralBalance: 0 };
    });
  }

  // ============ DAILY WHEEL ============

  async spinWheel(id: string, prize: number): Promise<{ success: boolean; user?: User; error?: string; nextSpinAt?: Date }> {
    return db.transaction(async (tx) => {
      const [claimed] = await tx.update(users)
        .set({ lastWheelSpin: new Date() })
        .where(and(
          eq(users.id, id),
          or(isNull(users.lastWheelSpin), sql`${users.lastWheelSpin} <= now() - interval '24 hours'`),
        ))
        .returning();
      if (!claimed) {
        const [user] = await tx.select().from(users).where(eq(users.id, id));
        if (!user) return { success: false, error: "User not found" };
        const nextSpinAt = new Date(new Date(user.lastWheelSpin!).getTime() + 24 * 60 * 60 * 1000);
        return { success: false, error: "Already spun today", nextSpinAt };
      }
      const user = prize > 0
        ? await this.adjustBalance(id, prize, "stars", "wheel", `Daily wheel prize: ${prize} Stars`, tx)
        : claimed;
      return { success: true, user };
    });
  }

  // ============ POKER ============

  async getPokerTables(): Promise<PokerTable[]> {
    return db.select().from(pokerTables).where(eq(pokerTables.isActive, true)).orderBy(pokerTables.bigBlind);
  }

  async getPokerTable(id: string): Promise<PokerTable | undefined> {
    const [table] = await db.select().from(pokerTables).where(eq(pokerTables.id, id));
    return table;
  }

  async getTableSeats(tableId: string): Promise<PokerSeat[]> {
    return db.select().from(pokerSeats).where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.isActive, true)));
  }

  async getPlayerSeat(tableId: string, odejs: string): Promise<PokerSeat | undefined> {
    const [seat] = await db.select().from(pokerSeats).where(
      and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true))
    );
    return seat;
  }

  async getPlayerSeats(odejs: string): Promise<PokerSeat[]> {
    return db.select().from(pokerSeats).where(and(eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true)));
  }

  /** Seat (unique partial indexes) and buy-in debit in one transaction. */
  async acquireSeatWithBuyIn(tableId: string, tableName: string, odejs: string, seatNumber: number, buyIn: number): Promise<{ success: boolean; seat?: PokerSeat; error?: string; existingSeat?: PokerSeat }> {
    try {
      return await db.transaction(async (tx) => {
        // Poker chips stay priced in $; the buy-in is paid in Stars at the fixed rate
        await this.adjustBalance(odejs, -toStars(buyIn), "stars", "poker_buyin", `Poker buy-in at ${tableName}`, tx);
        const [seat] = await tx.insert(pokerSeats).values({ tableId, odejs, seatNumber, chipStack: buyIn }).returning();
        return { success: true, seat };
      });
    } catch (error: any) {
      if (error instanceof InsufficientFundsError) return { success: false, error: "Insufficient balance" };
      if (isUniqueViolation(error)) {
        const existingSeat = await this.getPlayerSeat(tableId, odejs);
        if (existingSeat) return { success: false, error: "Already seated at this table", existingSeat };
        return { success: false, error: "Seat was just taken by another player" };
      }
      throw error;
    }
  }

  /** Deactivates the seat; returns true only for the call that actually removed it. */
  async removePlayerFromTable(tableId: string, odejs: string): Promise<boolean> {
    const rows = await db.update(pokerSeats)
      .set({ isActive: false })
      .where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true)))
      .returning({ id: pokerSeats.id });
    return rows.length > 0;
  }

  /** Leaves the table and returns `amount` to the balance in one transaction (exactly once). */
  async cashOutSeat(tableId: string, odejs: string, amount: number): Promise<boolean> {
    return db.transaction(async (tx) => {
      const rows = await tx.update(pokerSeats)
        .set({ isActive: false, chipStack: 0 })
        .where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true)))
        .returning({ id: pokerSeats.id });
      if (rows.length === 0) return false;
      if (amount > 0 && !odejs.startsWith("bot_")) {
        await this.adjustBalance(odejs, toStars(amount), "stars", "poker_cashout", "Poker cashout", tx);
      }
      return true;
    });
  }

  async updateTablePlayerCount(tableId: string, count: number): Promise<void> {
    await db.update(pokerTables).set({ currentPlayers: count }).where(eq(pokerTables.id, tableId));
  }

  async refreshTablePlayerCount(tableId: string): Promise<void> {
    const seats = await this.getTableSeats(tableId);
    await this.updateTablePlayerCount(tableId, seats.length);
  }

  async updatePlayerChipStack(tableId: string, odejs: string, chipStack: number): Promise<void> {
    await db.update(pokerSeats)
      .set({ chipStack })
      .where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true)));
  }

  async updateSeatChipStack(tableId: string, seatNumber: number, chipStack: number): Promise<void> {
    await db.update(pokerSeats)
      .set({ chipStack })
      .where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.seatNumber, seatNumber), eq(pokerSeats.isActive, true)));
  }

  /** Rebuy debit and seat stack update in one transaction. */
  async rebuySeat(tableId: string, tableName: string, odejs: string, amount: number): Promise<void> {
    await db.transaction(async (tx) => {
      await this.adjustBalance(odejs, -toStars(amount), "stars", "poker_rebuy", `Poker rebuy at ${tableName}`, tx);
      await tx.update(pokerSeats)
        .set({ chipStack: sql`${pokerSeats.chipStack} + ${roundMoney(amount)}` })
        .where(and(eq(pokerSeats.tableId, tableId), eq(pokerSeats.odejs, odejs), eq(pokerSeats.isActive, true)));
    });
  }

  /** P-05: rake is persisted per hand so it survives restarts. */
  async recordPokerHand(hand: { tableId: string; handNumber: number; smallBlind: number; bigBlind: number; pot: number; rake: number; communityCards: unknown; winners: unknown; dealerSeat: number }): Promise<void> {
    await db.insert(pokerHands).values({
      tableId: hand.tableId,
      handNumber: hand.handNumber,
      smallBlind: hand.smallBlind,
      bigBlind: hand.bigBlind,
      pot: roundMoney(hand.pot),
      rake: roundMoney(hand.rake),
      communityCards: JSON.stringify(hand.communityCards),
      winners: JSON.stringify(hand.winners),
      status: "finished",
      dealerSeat: hand.dealerSeat,
      finishedAt: new Date(),
    });
  }

  async getTotalRake(): Promise<number> {
    const [row] = await db.select({ total: sql<string>`coalesce(sum(${pokerHands.rake}), 0)` }).from(pokerHands);
    return Number(row?.total ?? 0);
  }

  // ============ SPIN & GO (P-07) ============

  /** Returns buy-ins that were charged for Spin&Go but never refunded (feature is disabled). Idempotent. */
  async refundUnfinishedSpinGoBuyIns(): Promise<number> {
    const rows = await db
      .select({ userId: balanceHistory.odejs, net: sql<string>`sum(case when ${balanceHistory.currency} = 'stars' then ${balanceHistory.amount} / ${STARS_PER_USD} else ${balanceHistory.amount} end)` })
      .from(balanceHistory)
      .where(inArray(balanceHistory.type, ["spingo_buyin", "spingo_refund"]))
      .groupBy(balanceHistory.odejs);
    let refunded = 0;
    for (const row of rows) {
      const net = Number(row.net);
      if (net < 0) {
        const exists = await this.getUser(row.userId);
        if (!exists) continue;
        await this.adjustBalance(row.userId, toStars(-net), "stars", "spingo_refund", "Spin&Go disabled: buy-in returned");
        refunded++;
      }
    }
    return refunded;
  }

  // ============ TOURNAMENTS ============

  async getTournaments(): Promise<Tournament[]> {
    return db.select().from(tournaments).orderBy(desc(tournaments.startAt));
  }

  async getActiveTournaments(): Promise<Tournament[]> {
    return db.select().from(tournaments).where(
      or(eq(tournaments.status, "upcoming"), eq(tournaments.status, "active"))
    ).orderBy(tournaments.startAt);
  }

  async getTournament(id: string): Promise<Tournament | undefined> {
    const [tournament] = await db.select().from(tournaments).where(eq(tournaments.id, id));
    return tournament;
  }

  async createTournament(tournament: InsertTournament): Promise<Tournament> {
    const [created] = await db.insert(tournaments).values(tournament).returning();
    return created;
  }

  async updateTournamentStatus(id: string, status: string): Promise<Tournament | undefined> {
    const [updated] = await db.update(tournaments).set({ status }).where(eq(tournaments.id, id)).returning();
    return updated;
  }

  async getTournamentEntries(tournamentId: string): Promise<TournamentEntry[]> {
    return db.select().from(tournamentEntries)
      .where(eq(tournamentEntries.tournamentId, tournamentId))
      .orderBy(desc(tournamentEntries.score));
  }

  async getTournamentEntry(tournamentId: string, userId: string): Promise<TournamentEntry | undefined> {
    const [entry] = await db.select().from(tournamentEntries)
      .where(and(eq(tournamentEntries.tournamentId, tournamentId), eq(tournamentEntries.odejs, userId)));
    return entry;
  }

  /** Entry (unique), capacity check and entry fee in one transaction. */
  async joinTournament(tournament: Tournament, userId: string): Promise<TournamentEntry> {
    return db.transaction(async (tx) => {
      const [counted] = await tx.update(tournaments)
        .set({ currentPlayers: sql`coalesce(${tournaments.currentPlayers}, 0) + 1` })
        .where(and(
          eq(tournaments.id, tournament.id),
          sql`(${tournaments.maxPlayers} IS NULL OR coalesce(${tournaments.currentPlayers}, 0) < ${tournaments.maxPlayers})`,
        ))
        .returning();
      if (!counted) throw new ConflictError("Tournament is full");
      let entry: TournamentEntry;
      try {
        [entry] = await tx.insert(tournamentEntries).values({ tournamentId: tournament.id, odejs: userId }).returning();
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("Already joined this tournament");
        throw error;
      }
      if (tournament.entryFee > 0) {
        await this.adjustBalance(userId, -toStars(tournament.entryFee), "stars", "tournament_entry", `Entry fee for ${tournament.name}`, tx);
      }
      return entry;
    });
  }

  // ============ VIP CHAT ============

  async getChatMessages(limit: number = 50): Promise<ChatMessage[]> {
    return db.select().from(chatMessages).orderBy(desc(chatMessages.createdAt)).limit(clampLimit(limit, 50));
  }

  async createChatMessage(message: InsertChatMessage): Promise<ChatMessage> {
    const [newMessage] = await db.insert(chatMessages).values(message).returning();
    return newMessage;
  }

  async getLastUserMessage(odejs: string): Promise<ChatMessage | undefined> {
    const [lastMessage] = await db.select().from(chatMessages)
      .where(eq(chatMessages.odejs, odejs))
      .orderBy(desc(chatMessages.createdAt))
      .limit(1);
    return lastMessage;
  }

  async deleteChatMessage(id: string): Promise<boolean> {
    const result = await db.delete(chatMessages).where(eq(chatMessages.id, id)).returning();
    return result.length > 0;
  }

  // ============ RAFFLES ============

  async getRaffles(): Promise<Raffle[]> {
    return db.select().from(raffles).orderBy(desc(raffles.createdAt));
  }

  async getActiveRaffle(): Promise<Raffle | undefined> {
    const [raffle] = await db.select().from(raffles).where(eq(raffles.status, "active"));
    return raffle;
  }

  async getRaffle(id: string): Promise<Raffle | undefined> {
    const [raffle] = await db.select().from(raffles).where(eq(raffles.id, id));
    return raffle;
  }

  async createRaffle(raffle: InsertRaffle): Promise<Raffle> {
    const [created] = await db.insert(raffles).values(raffle).returning();
    return created;
  }

  async updateRaffleStatus(id: string, status: string): Promise<Raffle | undefined> {
    const [updated] = await db.update(raffles).set({ status }).where(eq(raffles.id, id)).returning();
    return updated;
  }

  async activateRaffle(id: string): Promise<Raffle | undefined> {
    return db.transaction(async (tx) => {
      await tx.update(raffles).set({ status: "cancelled" }).where(eq(raffles.status, "active"));
      const [updated] = await tx.update(raffles).set({ status: "active" }).where(eq(raffles.id, id)).returning();
      return updated;
    });
  }

  async endRaffle(id: string, endedBy: string): Promise<Raffle | undefined> {
    const [updated] = await db.update(raffles)
      .set({ status: "spinning", endedAt: new Date(), endedBy })
      .where(and(eq(raffles.id, id), eq(raffles.status, "active")))
      .returning();
    return updated;
  }

  async getRaffleEntries(raffleId: string): Promise<RaffleEntry[]> {
    return db.select().from(raffleEntries).where(eq(raffleEntries.raffleId, raffleId));
  }

  async getRaffleEntry(raffleId: string, odejs: string): Promise<RaffleEntry | undefined> {
    const [entry] = await db.select().from(raffleEntries)
      .where(and(eq(raffleEntries.raffleId, raffleId), eq(raffleEntries.odejs, odejs)));
    return entry;
  }

  async joinRaffle(entry: InsertRaffleEntry): Promise<RaffleEntry> {
    return db.transaction(async (tx) => {
      let created: RaffleEntry;
      try {
        [created] = await tx.insert(raffleEntries).values(entry).returning();
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError("Already joined this raffle");
        throw error;
      }
      await tx.update(raffles)
        .set({ currentParticipants: sql`coalesce(${raffles.currentParticipants}, 0) + 1` })
        .where(eq(raffles.id, entry.raffleId));
      return created;
    });
  }

  async getRaffleWinners(raffleId: string): Promise<RaffleWinner[]> {
    return db.select().from(raffleWinners).where(eq(raffleWinners.raffleId, raffleId)).orderBy(raffleWinners.rank);
  }

  async drawRaffleWinners(raffleId: string, endedBy: string): Promise<RaffleWinner[]> {
    const raffle = await this.getRaffle(raffleId);
    if (!raffle) return [];

    const entries = await this.getRaffleEntries(raffleId);
    const shuffled = secureShuffle(entries);
    const winnerCount = Math.min(raffle.maxWinners || 1, shuffled.length);

    return db.transaction(async (tx) => {
      const winners: RaffleWinner[] = [];
      for (let rank = 1; rank <= winnerCount; rank++) {
        const entry = shuffled[rank - 1];
        const [winner] = await tx.insert(raffleWinners).values({
          raffleId,
          odejs: entry.odejs,
          username: entry.username,
          firstName: entry.firstName,
          rank,
        }).returning();
        winners.push(winner);
      }
      await tx.update(raffles)
        .set({ status: "completed", endedAt: new Date(), endedBy })
        .where(eq(raffles.id, raffleId));
      return winners;
    });
  }

  // ============ SLOT / GAME SESSIONS (win limiter, S-10) ============

  async getUserSlotSession(odejs: string, gameType: string): Promise<UserSlotSession | undefined> {
    const [session] = await db.select().from(userSlotSessions)
      .where(and(eq(userSlotSessions.odejs, odejs), eq(userSlotSessions.gameType, gameType)));
    return session;
  }

  /** Accumulates per-game results for every game (not only Egypt/Minedrop). */
  async recordGameSession(odejs: string, gameType: string, wagered: number, won: number): Promise<void> {
    const profit = roundMoney(won - wagered);
    await db.insert(userSlotSessions)
      .values({ odejs, gameType, sessionProfit: profit, totalWagered: roundMoney(wagered), totalWon: roundMoney(won) })
      .onConflictDoUpdate({
        target: [userSlotSessions.odejs, userSlotSessions.gameType],
        set: {
          sessionProfit: sql`coalesce(${userSlotSessions.sessionProfit}, 0) + ${profit}`,
          totalWagered: sql`coalesce(${userSlotSessions.totalWagered}, 0) + ${roundMoney(wagered)}`,
          totalWon: sql`coalesce(${userSlotSessions.totalWon}, 0) + ${roundMoney(won)}`,
          lastSpinAt: new Date(),
        },
      });
  }
}

export type IStorage = DatabaseStorage;

export const storage = new DatabaseStorage();
