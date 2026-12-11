import type { Express, Request, Response, NextFunction } from "express";
import { z } from "zod";
import { roundMoney, type Currency, type GameRound } from "@shared/schema";
import { storage } from "./storage";
import { secureRandom, secureInt, securePick, secureShuffle, secureId } from "./rng";
import {
  currencyField, validateBetAmount, sendError, settleInstantRound, recordClosedRound, balanceOf, BetValidationError,
} from "./gameSettlement";

// ============================================================================
// Shared helpers
// ============================================================================

const HOUSE_EDGE = 0.03; // 97% RTP for the provably-honest games

function parseState<T>(round: GameRound): T {
  return JSON.parse(round.state) as T;
}

/** Games can be switched off by the admin; this is now enforced on the server, not only in the UI. */
async function requireGamesEnabled(_req: Request, res: Response, next: NextFunction) {
  try {
    const settings = await storage.getSettings();
    if (settings.gamesDisabled) {
      res.status(403).json({ error: settings.gamesDisabledMessage || "Games are temporarily disabled" });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
}

interface WinLimitSettings {
  enabled: boolean;
  maxMultiplier: number;
  maxAbsoluteWin: number;
}

async function getWinLimitSettings(): Promise<WinLimitSettings> {
  const settings = await storage.getSettings();
  return {
    enabled: settings.winLimitEnabled ?? true,
    maxMultiplier: settings.maxWinMultiplier ?? 20,
    maxAbsoluteWin: settings.maxAbsoluteWin ?? 25,
  };
}

/**
 * Caps a single payout (admin-configured exposure limit). The cap is applied transparently:
 * the bet record stores the multiplier that was actually paid.
 */
async function applyWinLimit(bet: number, potentialWin: number, currency: Currency): Promise<number> {
  if (!(potentialWin > 0)) return 0;
  const settings = await getWinLimitSettings();
  if (!settings.enabled) return roundMoney(potentialWin);
  const absoluteCap = currency === "stars" ? settings.maxAbsoluteWin * 50 : settings.maxAbsoluteWin;
  const limited = Math.min(potentialWin, bet * settings.maxMultiplier, absoluteCap);
  return roundMoney(limited);
}

const betBody = z.object({
  amount: z.number().positive(),
  currency: currencyField,
});

function getUserId(req: Request): string {
  return req.userId!;
}

// ============================================================================
// CRASH (server-held round, G-01)
// ============================================================================

const CRASH_GROWTH = 0.1; // multiplier(t) = e^(0.1 * t_seconds), same curve as the client animation
const crashTimers = new Map<string, NodeJS.Timeout>();

function crashMultiplierAt(elapsedMs: number): number {
  return Math.floor(Math.exp((CRASH_GROWTH * Math.max(0, elapsedMs)) / 1000) * 100) / 100;
}

function crashTimeMs(crashPoint: number): number {
  return (Math.log(crashPoint) / CRASH_GROWTH) * 1000;
}

function generateCrashPoint(): number {
  const r = secureRandom();
  const point = Math.floor(((1 - HOUSE_EDGE) / (1 - r)) * 100) / 100;
  return Math.min(1000, Math.max(1, point));
}

interface CrashState {
  crashPoint: number;
  startedAt: number;
  /** Optional automatic cash-out multiplier chosen by the player before the round. */
  autoCashout?: number;
}

/** True when the player's auto cash-out is hit before the crash. */
function autoCashoutWins(state: CrashState): boolean {
  return !!state.autoCashout && state.autoCashout > 1 && state.autoCashout < state.crashPoint;
}

/** Pays an automatic cash-out at its multiplier. */
async function settleCrashAutoCashout(round: GameRound) {
  const state = parseState<CrashState>(round);
  const currency = round.currency as Currency;
  const multiplier = state.autoCashout!;
  const payout = await applyWinLimit(round.betAmount, round.betAmount * multiplier, currency);
  const closed = await storage.closeGameRound(round.id, "won", payout);
  if (closed) {
    await recordClosedRound(round.odejs, "crash", currency, round.betAmount, payout, { cashoutAt: multiplier, crashPoint: state.crashPoint, auto: true });
  }
  const timer = crashTimers.get(round.id);
  if (timer) clearTimeout(timer);
  crashTimers.delete(round.id);
  return closed;
}

/** Ends a round whose time ran out: an auto cash-out below the crash point wins, otherwise it is lost. */
async function settleCrashEnd(round: GameRound) {
  const state = parseState<CrashState>(round);
  if (autoCashoutWins(state)) return settleCrashAutoCashout(round);
  await settleCrashLoss(round);
  return null;
}

async function settleCrashLoss(round: GameRound) {
  const state = parseState<CrashState>(round);
  const closed = await storage.closeGameRound(round.id, "lost", 0);
  if (closed) {
    await recordClosedRound(round.odejs, "crash", round.currency as Currency, round.betAmount, 0, { crashPoint: state.crashPoint });
  }
  const timer = crashTimers.get(round.id);
  if (timer) clearTimeout(timer);
  crashTimers.delete(round.id);
}

// ============================================================================
// MINES (server-held mine positions, G-02 / S-13)
// ============================================================================

const MINES_GRID = 25;

interface MinesState {
  mines: number[];
  revealed: number[];
  minesCount: number;
}

/** Fair multiplier: (1 - edge) / P(all revealed cells are safe). */
function minesMultiplier(revealed: number, mines: number): number {
  if (revealed <= 0) return 1;
  let probability = 1;
  for (let i = 0; i < revealed; i++) {
    probability *= (MINES_GRID - mines - i) / (MINES_GRID - i);
  }
  return Math.floor(((1 - HOUSE_EDGE) / probability) * 100) / 100;
}

// ============================================================================
// BLACKJACK (server-side deck, G-05)
// ============================================================================

type Suit = "hearts" | "diamonds" | "clubs" | "spades";
interface Card { suit: Suit; value: string; numValue: number }

interface BlackjackState {
  deck: Card[];
  player: Card[];
  dealer: Card[];
  stake: number;
  doubled: boolean;
}

function newShuffledDeck(): Card[] {
  const suits: Suit[] = ["hearts", "diamonds", "clubs", "spades"];
  const values = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
  const deck: Card[] = [];
  for (const suit of suits) {
    values.forEach((value, i) => {
      const numValue = value === "A" ? 11 : ["J", "Q", "K"].includes(value) ? 10 : i + 1;
      deck.push({ suit, value, numValue });
    });
  }
  return secureShuffle(deck);
}

function handValue(hand: Card[]): number {
  let total = hand.reduce((sum, c) => sum + c.numValue, 0);
  let aces = hand.filter((c) => c.value === "A").length;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  return total;
}

function isBlackjack(hand: Card[]) {
  return hand.length === 2 && handValue(hand) === 21;
}

type BlackjackResult = "win" | "lose" | "push" | "blackjack";

function blackjackView(round: GameRound, state: BlackjackState, finished: boolean, result?: BlackjackResult, payout?: number, newBalance?: number) {
  return {
    gameId: round.id,
    playerHand: state.player,
    dealerHand: finished ? state.dealer : [state.dealer[0]],
    dealerHidden: !finished,
    playerValue: handValue(state.player),
    dealerValue: finished ? handValue(state.dealer) : handValue([state.dealer[0]]),
    stake: state.stake,
    doubled: state.doubled,
    finished,
    result: result ?? null,
    payout: payout ?? 0,
    newBalance,
  };
}

async function finishBlackjack(round: GameRound, state: BlackjackState, playerStood: boolean) {
  const playerTotal = handValue(state.player);
  let result: BlackjackResult;
  if (playerTotal > 21) {
    result = "lose";
  } else {
    if (playerStood) {
      while (handValue(state.dealer) < 17) state.dealer.push(state.deck.shift()!);
    }
    const dealerTotal = handValue(state.dealer);
    if (isBlackjack(state.player) && !isBlackjack(state.dealer)) result = "blackjack";
    else if (isBlackjack(state.dealer) && !isBlackjack(state.player)) result = "lose";
    else if (dealerTotal > 21 || playerTotal > dealerTotal) result = "win";
    else if (playerTotal < dealerTotal) result = "lose";
    else result = "push";
  }
  const currency = round.currency as Currency;
  let payout = 0;
  if (result === "blackjack") payout = state.stake * 2.5;
  else if (result === "win") payout = state.stake * 2;
  else if (result === "push") payout = state.stake;
  if (result === "win" || result === "blackjack") {
    payout = Math.max(state.stake, await applyWinLimit(state.stake, payout, currency));
  }
  payout = roundMoney(payout);

  const status = payout > 0 ? (result === "push" ? "refunded" : "won") : "lost";
  const closed = await storage.closeGameRound(round.id, status, payout, state);
  if (!closed) return null;
  await recordClosedRound(round.odejs, "blackjack", currency, state.stake, payout, {
    result, player: state.player, dealer: state.dealer, doubled: state.doubled,
  });
  const user = closed.user ?? await storage.getUser(round.odejs);
  return { result, payout, newBalance: user ? balanceOf(user, currency) : undefined };
}

// ============================================================================
// SLOT HELPERS
// ============================================================================

const LUXE_ROWS = 4;
const LUXE_COLS = 5;

interface StickyFrame { row: number; col: number; type: string; value: number; canDouble?: boolean }

interface BonusState {
  remaining: number;
  betAmount: number;
  stickyFrames?: StickyFrame[];
  bonusTrigger?: string | null;
  grid?: unknown;
}

function regularBonusMultiplier(): number {
  const roll = secureRandom();
  if (roll < 0.10) return 6;
  if (roll < 0.25) return 5;
  if (roll < 0.45) return 4;
  if (roll < 0.70) return 3;
  return 2;
}

function randomFramePositions(count: number): Array<{ row: number; col: number }> {
  const all: Array<{ row: number; col: number }> = [];
  for (let row = 0; row < LUXE_ROWS; row++) for (let col = 0; col < LUXE_COLS; col++) all.push({ row, col });
  return secureShuffle(all).slice(0, count);
}

function luxeBonusFrames(trigger: "velvet_nights" | "golden_hits" | "black_and_gold"): StickyFrame[] {
  if (trigger === "velvet_nights") {
    return randomFramePositions(3).map((p) => ({ ...p, type: "multiplier", value: 2, canDouble: true }));
  }
  const count = trigger === "golden_hits" ? 2 : 1;
  return randomFramePositions(count).map((p) => ({ ...p, type: "multiplier", value: regularBonusMultiplier() }));
}

/** Opens (or extends) the server-side free-spin round of a slot. */
async function grantFreeSpins(userId: string, gameType: string, currency: Currency, betAmount: number, spins: number, extra: Partial<BonusState> = {}) {
  const existing = await storage.getActiveGameRound(userId, gameType);
  if (existing) {
    const state = parseState<BonusState>(existing);
    const next: BonusState = { ...state, remaining: state.remaining + spins };
    if (extra.stickyFrames && (!state.stickyFrames || state.stickyFrames.length === 0)) next.stickyFrames = extra.stickyFrames;
    if (extra.grid !== undefined) next.grid = extra.grid;
    await storage.casGameRoundState(existing.id, existing.state, next);
    return;
  }
  await storage.createGameRound(userId, gameType, currency, betAmount, { remaining: spins, betAmount, ...extra });
}

/** Takes one free spin from the server-side round (compare-and-swap, so a spin cannot be used twice). */
async function consumeFreeSpin(userId: string, gameType: string): Promise<{ round: GameRound; state: BonusState } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const round = await storage.getActiveGameRound(userId, gameType);
    if (!round) return null;
    const state = parseState<BonusState>(round);
    if (state.remaining <= 0) {
      await storage.closeGameRound(round.id, "won", 0);
      return null;
    }
    const next = { ...state, remaining: state.remaining - 1 };
    if (await storage.casGameRoundState(round.id, round.state, next)) {
      return { round: { ...round, state: JSON.stringify(next) }, state: next };
    }
  }
  return null;
}

async function finishFreeSpinRoundIfDone(round: GameRound, state: BonusState, nextState?: BonusState) {
  const finalState = nextState ?? state;
  if (finalState.remaining <= 0) {
    await storage.closeGameRound(round.id, "won", 0, finalState);
  } else if (nextState) {
    await storage.casGameRoundState(round.id, round.state, nextState);
  }
}

async function getRtp(field: "luxeRtpPercent" | "egyptRtpPercent" | "minedropRtpPercent", fallback = 45): Promise<number> {
  const settings = await storage.getSettings();
  return ((settings[field] as number | null | undefined) ?? fallback) / 100;
}

// ============================================================================
// ROUTES
// ============================================================================

export function registerGameRoutes(app: Express) {
  app.use("/api/games", (req, res, next) => (req.method === "POST" ? requireGamesEnabled(req, res, next) : next()));

  // ---------------- CRASH ----------------
  app.post("/api/games/crash/start", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.parse(req.body);
      validateBetAmount("crash", data.amount, data.currency);

      const active = await storage.getActiveGameRound(userId, "crash");
      if (active) {
        const state = parseState<CrashState>(active);
        if (Date.now() - state.startedAt >= crashTimeMs(state.crashPoint)) await settleCrashEnd(active);
        else return res.status(409).json({ error: "Round already in progress", gameId: active.id });
      }

      const { autoCashout } = z.object({ autoCashout: z.number().min(1.01).max(1000).optional() }).parse(req.body);
      const state: CrashState = { crashPoint: generateCrashPoint(), startedAt: Date.now(), autoCashout: autoCashout ? Math.floor(autoCashout * 100) / 100 : undefined };
      const { round, user } = await storage.startGameRound(userId, "crash", data.currency, data.amount, state);

      // Settles at the auto cash-out moment if it comes first, otherwise right after the crash
      const settleAt = autoCashoutWins(state) ? crashTimeMs(state.autoCashout!) : crashTimeMs(state.crashPoint) + 1000;
      const timer = setTimeout(() => {
        storage.getGameRound(round.id, userId)
          .then((r) => (r && r.status === "active" ? settleCrashEnd(r) : undefined))
          .catch((e) => console.error("Crash auto-settle error:", e));
      }, settleAt);
      crashTimers.set(round.id, timer);

      // The crash point is NOT sent to the client.
      res.json({ gameId: round.id, startedAt: state.startedAt, newBalance: balanceOf(user, data.currency) });
    } catch (error) {
      sendError(res, error, "Crash start error");
    }
  });

  app.get("/api/games/crash/:gameId/status", async (req, res) => {
    try {
      const round = await storage.getGameRound(req.params.gameId, getUserId(req));
      if (!round) return res.status(404).json({ error: "Game not found" });
      const state = parseState<CrashState>(round);
      const elapsed = Date.now() - state.startedAt;
      if (round.status === "active") {
        if (autoCashoutWins(state) && elapsed >= crashTimeMs(state.autoCashout!)) {
          const closed = await settleCrashAutoCashout(round);
          return res.json({
            crashed: false, cashedOut: true, auto: true, multiplier: crashMultiplierAt(elapsed),
            cashoutAt: state.autoCashout, crashPoint: state.crashPoint, payout: closed?.round.payout ?? 0,
            newBalance: closed?.user ? balanceOf(closed.user, round.currency as Currency) : undefined,
          });
        }
        if (elapsed >= crashTimeMs(state.crashPoint)) {
          await settleCrashLoss(round);
          return res.json({ crashed: true, crashPoint: state.crashPoint, multiplier: state.crashPoint });
        }
        return res.json({ crashed: false, multiplier: crashMultiplierAt(elapsed), elapsed });
      }
      res.json({
        crashed: round.status === "lost",
        cashedOut: round.status === "won",
        auto: round.status === "won" && autoCashoutWins(state),
        cashoutAt: autoCashoutWins(state) ? state.autoCashout : undefined,
        multiplier: crashMultiplierAt(elapsed),
        crashPoint: state.crashPoint,
        payout: round.payout,
      });
    } catch (error) {
      sendError(res, error, "Crash status error");
    }
  });

  app.post("/api/games/crash/cashout", async (req, res) => {
    try {
      const userId = getUserId(req);
      const { gameId } = z.object({ gameId: z.string() }).parse(req.body);
      const round = await storage.getGameRound(gameId, userId);
      if (!round || round.status !== "active") return res.status(400).json({ error: "No active round" });

      const state = parseState<CrashState>(round);
      const elapsedNow = Date.now() - state.startedAt;
      if (autoCashoutWins(state) && elapsedNow >= crashTimeMs(state.autoCashout!)) {
        const closed = await settleCrashAutoCashout(round);
        return res.json({
          success: true, auto: true, multiplier: state.autoCashout, crashPoint: state.crashPoint, payout: closed?.round.payout ?? 0,
          newBalance: closed?.user ? balanceOf(closed.user, round.currency as Currency) : undefined,
        });
      }
      const multiplier = crashMultiplierAt(elapsedNow);
      const currency = round.currency as Currency;
      if (multiplier >= state.crashPoint) {
        await settleCrashLoss(round);
        return res.json({ success: false, crashed: true, crashPoint: state.crashPoint });
      }

      const payout = await applyWinLimit(round.betAmount, round.betAmount * multiplier, currency);
      const closed = await storage.closeGameRound(round.id, "won", payout);
      if (!closed) return res.status(409).json({ error: "Round already finished" });
      const timer = crashTimers.get(round.id);
      if (timer) clearTimeout(timer);
      crashTimers.delete(round.id);

      await recordClosedRound(userId, "crash", currency, round.betAmount, payout, { cashoutAt: multiplier, crashPoint: state.crashPoint });
      res.json({
        success: true,
        multiplier,
        payout,
        crashPoint: state.crashPoint,
        newBalance: closed.user ? balanceOf(closed.user, currency) : undefined,
      });
    } catch (error) {
      sendError(res, error, "Crash cashout error");
    }
  });

  // ---------------- AVIAMASTERS (settled at start, G-04) ----------------
  const aviaResults = new Map<string, { userId: string; won: boolean; payout: number; multiplier: number; newBalance: number; createdAt: number }>();
  setInterval(() => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    aviaResults.forEach((value, key) => { if (value.createdAt < cutoff) aviaResults.delete(key); });
  }, 60_000).unref();

  app.post("/api/games/aviamasters/start", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.parse(req.body);
      validateBetAmount("aviamasters", data.amount, data.currency);

      const collectibles: Array<{ x: number; y: number; type: string; value: number }> = [];
      const count = 8 + secureInt(0, 12);
      for (let i = 0; i < count; i++) {
        const x = 0.15 + (i / count) * 0.7;
        const y = 0.2 + secureRandom() * 0.5;
        const roll = secureRandom();
        if (roll < 0.15) collectibles.push({ x, y, type: "rocket", value: 0.5 });
        else if (roll < 0.4) collectibles.push({ x, y, type: "multiply", value: securePick([2, 3, 4, 5]) });
        else collectibles.push({ x, y, type: "add", value: securePick([1, 2, 5, 10]) });
      }
      let flightMultiplier = 1;
      for (const c of collectibles) {
        if (c.type === "add") flightMultiplier += c.value * 0.1;
        else if (c.type === "multiply") flightMultiplier *= 1 + c.value * 0.1;
        else flightMultiplier *= c.value;
      }
      flightMultiplier = Math.round(Math.min(flightMultiplier, 250) * 100) / 100;

      // Landing probability makes the expected return exactly (1 - edge) for every flight.
      const landingChance = Math.min(1 - HOUSE_EDGE, (1 - HOUSE_EDGE) / Math.max(flightMultiplier, 1));
      const success = secureRandom() < landingChance;
      const potential = success ? data.amount * flightMultiplier : 0;
      const payout = success ? await applyWinLimit(data.amount, potential, data.currency) : 0;
      const crashPoint = success ? 1 : 0.2 + secureRandom() * 0.6;

      const user = await settleInstantRound({
        userId, gameType: "aviamasters", currency: data.currency, amount: data.amount, payout,
        gameData: { flightMultiplier, success, collectibles: collectibles.length },
      });
      const gameId = secureId("avia");
      const multiplier = data.amount > 0 ? Math.round((payout / data.amount) * 100) / 100 : 0;
      aviaResults.set(gameId, { userId, won: payout > 0, payout, multiplier, newBalance: balanceOf(user, data.currency), createdAt: Date.now() });

      res.json({
        gameId,
        success,
        multiplier,
        crashPoint,
        collectibles,
        payout,
        newBalance: balanceOf(user, data.currency),
      });
    } catch (error) {
      sendError(res, error, "Aviamasters start error");
    }
  });

  // Kept for client compatibility: the round is already settled; this only reports the result.
  app.post("/api/games/aviamasters/end", async (req, res) => {
    try {
      const { gameId } = z.object({ gameId: z.string() }).parse(req.body);
      const result = aviaResults.get(gameId);
      if (!result || result.userId !== getUserId(req)) return res.status(400).json({ error: "Invalid or expired game" });
      aviaResults.delete(gameId);
      res.json({ success: true, won: result.won, payout: result.payout, multiplier: result.multiplier, newBalance: result.newBalance });
    } catch (error) {
      sendError(res, error, "Aviamasters end error");
    }
  });

  // ---------------- MINES ----------------
  app.post("/api/games/mines/start", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.extend({ minesCount: z.number().int().min(1).max(24) }).parse(req.body);
      validateBetAmount("mines", data.amount, data.currency);

      const active = await storage.getActiveGameRound(userId, "mines");
      if (active) return res.status(409).json({ error: "Finish the current game first", gameId: active.id });

      const positions = Array.from({ length: MINES_GRID }, (_, i) => i);
      const state: MinesState = { mines: secureShuffle(positions).slice(0, data.minesCount), revealed: [], minesCount: data.minesCount };
      const { round, user } = await storage.startGameRound(userId, "mines", data.currency, data.amount, state);
      // Mine positions stay on the server.
      res.json({ gameId: round.id, newBalance: balanceOf(user, data.currency), multiplier: 1, nextMultiplier: minesMultiplier(1, data.minesCount) });
    } catch (error) {
      sendError(res, error, "Mines start error");
    }
  });

  app.get("/api/games/mines/active", async (req, res) => {
    try {
      const round = await storage.getActiveGameRound(getUserId(req), "mines");
      if (!round) return res.json(null);
      const state = parseState<MinesState>(round);
      res.json({
        gameId: round.id,
        betAmount: round.betAmount,
        currency: round.currency,
        minesCount: state.minesCount,
        revealed: state.revealed,
        multiplier: minesMultiplier(state.revealed.length, state.minesCount),
      });
    } catch (error) {
      sendError(res, error, "Mines active error");
    }
  });

  app.post("/api/games/mines/reveal", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = z.object({ gameId: z.string(), cellIndex: z.number().int().min(0).max(MINES_GRID - 1) }).parse(req.body);
      const round = await storage.getGameRound(data.gameId, userId);
      if (!round || round.status !== "active") return res.status(400).json({ error: "No active game" });

      const state = parseState<MinesState>(round);
      if (state.revealed.includes(data.cellIndex)) return res.status(400).json({ error: "Cell already revealed" });

      const currency = round.currency as Currency;
      if (state.mines.includes(data.cellIndex)) {
        const closed = await storage.closeGameRound(round.id, "lost", 0);
        if (!closed) return res.status(409).json({ error: "Game already finished" });
        await recordClosedRound(userId, "mines", currency, round.betAmount, 0, { revealed: state.revealed.length, mines: state.minesCount, hit: data.cellIndex });
        return res.json({ isMine: true, multiplier: 0, minePositions: state.mines, gameOver: true });
      }

      const next: MinesState = { ...state, revealed: [...state.revealed, data.cellIndex] };
      const multiplier = minesMultiplier(next.revealed.length, state.minesCount);
      const allSafeRevealed = next.revealed.length === MINES_GRID - state.minesCount;

      if (allSafeRevealed) {
        const payout = await applyWinLimit(round.betAmount, round.betAmount * multiplier, currency);
        const closed = await storage.closeGameRound(round.id, "won", payout, next);
        if (!closed) return res.status(409).json({ error: "Game already finished" });
        await recordClosedRound(userId, "mines", currency, round.betAmount, payout, { revealed: next.revealed.length, mines: state.minesCount });
        return res.json({
          isMine: false, multiplier, gameOver: true, payout, minePositions: state.mines,
          newBalance: closed.user ? balanceOf(closed.user, currency) : undefined,
        });
      }

      if (!(await storage.casGameRoundState(round.id, round.state, next))) {
        return res.status(409).json({ error: "Game state changed, try again" });
      }
      res.json({ isMine: false, multiplier, nextMultiplier: minesMultiplier(next.revealed.length + 1, state.minesCount), gameOver: false });
    } catch (error) {
      sendError(res, error, "Mines reveal error");
    }
  });

  app.post("/api/games/mines/cashout", async (req, res) => {
    try {
      const userId = getUserId(req);
      const { gameId } = z.object({ gameId: z.string() }).parse(req.body);
      const round = await storage.getGameRound(gameId, userId);
      if (!round || round.status !== "active") return res.status(400).json({ error: "No active game" });
      const state = parseState<MinesState>(round);
      if (state.revealed.length === 0) return res.status(400).json({ error: "Reveal at least one cell" });

      const currency = round.currency as Currency;
      const multiplier = minesMultiplier(state.revealed.length, state.minesCount);
      const payout = await applyWinLimit(round.betAmount, round.betAmount * multiplier, currency);
      const closed = await storage.closeGameRound(round.id, "won", payout);
      if (!closed) return res.status(409).json({ error: "Game already finished" });
      await recordClosedRound(userId, "mines", currency, round.betAmount, payout, { revealed: state.revealed.length, mines: state.minesCount });
      res.json({
        success: true, payout, multiplier, minePositions: state.mines,
        newBalance: closed.user ? balanceOf(closed.user, currency) : undefined,
      });
    } catch (error) {
      sendError(res, error, "Mines cashout error");
    }
  });

  // ---------------- DICE (honest roll, G-09) ----------------
  app.post("/api/games/dice/roll", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.extend({ target: z.number().int().min(2).max(98), isOver: z.boolean() }).parse(req.body);
      validateBetAmount("dice", data.amount, data.currency);

      // Roll 1..100. "Over X" wins on X+1..100, "Under X" wins on 1..X-1.
      const winChance = data.isOver ? (100 - data.target) / 100 : (data.target - 1) / 100;
      const multiplier = Math.floor(((1 - HOUSE_EDGE) / winChance) * 100) / 100;
      const roll = secureInt(1, 101);
      const isWin = data.isOver ? roll > data.target : roll < data.target;
      const payout = isWin ? await applyWinLimit(data.amount, data.amount * multiplier, data.currency) : 0;

      const user = await settleInstantRound({
        userId, gameType: "dice", currency: data.currency, amount: data.amount, payout,
        gameData: { roll, target: data.target, isOver: data.isOver, multiplier },
      });
      res.json({ roll, isWin, multiplier: isWin ? roundMoney(payout / data.amount) : 0, payout, newBalance: balanceOf(user, data.currency) });
    } catch (error) {
      sendError(res, error, "Dice roll error");
    }
  });

  // ---------------- ROCK PAPER SCISSORS (honest, draws possible, S-12) ----------------
  app.post("/api/games/scissors/play", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.extend({ choice: z.enum(["rock", "paper", "scissors"]) }).parse(req.body);
      validateBetAmount("scissors", data.amount, data.currency);

      const computerChoice = securePick(["rock", "paper", "scissors"] as const);
      const beats: Record<string, string> = { rock: "scissors", paper: "rock", scissors: "paper" };
      const result: "win" | "lose" | "draw" =
        data.choice === computerChoice ? "draw" : beats[data.choice] === computerChoice ? "win" : "lose";

      const WIN_MULTIPLIER = 1.94; // 1/3 * 1.94 + 1/3 * 1 = 97% RTP
      let payout = 0;
      if (result === "win") payout = await applyWinLimit(data.amount, data.amount * WIN_MULTIPLIER, data.currency);
      else if (result === "draw") payout = data.amount;

      const user = await settleInstantRound({
        userId, gameType: "scissors", currency: data.currency, amount: data.amount, payout,
        gameData: { playerChoice: data.choice, computerChoice, result },
      });
      res.json({
        playerChoice: data.choice,
        computerChoice,
        result,
        multiplier: roundMoney(payout / data.amount),
        payout,
        isWin: result === "win",
        newBalance: balanceOf(user, data.currency),
      });
    } catch (error) {
      sendError(res, error, "Scissors error");
    }
  });

  // ---------------- TURTLE RACE (honest) ----------------
  app.post("/api/games/turtle/race", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.extend({ selectedTurtle: z.enum(["red", "blue", "yellow"]) }).parse(req.body);
      validateBetAmount("turtle", data.amount, data.currency);

      const turtles = ["red", "blue", "yellow"] as const;
      const winner = securePick(turtles);
      const raceProgress: Record<string, number> = {};
      for (const t of turtles) raceProgress[t] = t === winner ? 100 : 70 + secureRandom() * 25;

      const WIN_MULTIPLIER = 2.91; // 1/3 * 2.91 = 97% RTP
      const isWin = winner === data.selectedTurtle;
      const payout = isWin ? await applyWinLimit(data.amount, data.amount * WIN_MULTIPLIER, data.currency) : 0;

      const user = await settleInstantRound({
        userId, gameType: "turtle", currency: data.currency, amount: data.amount, payout,
        gameData: { selectedTurtle: data.selectedTurtle, winner },
      });
      res.json({
        selectedTurtle: data.selectedTurtle, winner, raceProgress,
        multiplier: isWin ? roundMoney(payout / data.amount) : 0,
        payout, isWin, newBalance: balanceOf(user, data.currency),
      });
    } catch (error) {
      sendError(res, error, "Turtle race error");
    }
  });

  // ---------------- BLACKJACK (server-side deck and rules) ----------------
  app.post("/api/games/blackjack/start", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = betBody.parse(req.body);
      validateBetAmount("blackjack", data.amount, data.currency);

      const active = await storage.getActiveGameRound(userId, "blackjack");
      if (active) {
        const state = parseState<BlackjackState>(active);
        return res.status(409).json({ error: "Finish the current hand first", ...blackjackView(active, state, false) });
      }

      const deck = newShuffledDeck();
      const state: BlackjackState = {
        player: [deck.shift()!, deck.shift()!],
        dealer: [deck.shift()!, deck.shift()!],
        deck,
        stake: data.amount,
        doubled: false,
      };
      const { round, user } = await storage.startGameRound(userId, "blackjack", data.currency, data.amount, state);

      if (isBlackjack(state.player) || isBlackjack(state.dealer)) {
        const outcome = await finishBlackjack(round, state, false);
        return res.json(blackjackView(round, state, true, outcome?.result, outcome?.payout, outcome?.newBalance));
      }
      res.json(blackjackView(round, state, false, undefined, undefined, balanceOf(user, data.currency)));
    } catch (error) {
      sendError(res, error, "Blackjack start error");
    }
  });

  app.get("/api/games/blackjack/active", async (req, res) => {
    try {
      const round = await storage.getActiveGameRound(getUserId(req), "blackjack");
      if (!round) return res.json(null);
      res.json(blackjackView(round, parseState<BlackjackState>(round), false));
    } catch (error) {
      sendError(res, error, "Blackjack active error");
    }
  });

  const blackjackAction = (action: "hit" | "stand" | "double") => async (req: Request, res: Response) => {
    try {
      const userId = getUserId(req);
      const { gameId } = z.object({ gameId: z.string() }).parse(req.body);
      const round = await storage.getGameRound(gameId, userId);
      if (!round || round.status !== "active") return res.status(400).json({ error: "No active hand" });
      const state = parseState<BlackjackState>(round);
      const currency = round.currency as Currency;
      let newBalance: number | undefined;

      if (action === "double") {
        if (state.player.length !== 2 || state.doubled) return res.status(400).json({ error: "Double is only allowed on the first two cards" });
        const next: BlackjackState = { ...state, stake: roundMoney(state.stake * 2), doubled: true, player: [...state.player, state.deck[0]], deck: state.deck.slice(1) };
        // Claim the state first so a parallel request cannot double twice, then charge the extra stake.
        if (!(await storage.casGameRoundState(round.id, round.state, next))) return res.status(409).json({ error: "Hand changed, try again" });
        try {
          const user = await storage.adjustBalance(userId, -state.stake, currency, "bet", "blackjack double");
          newBalance = balanceOf(user, currency);
        } catch (error) {
          await storage.casGameRoundState(round.id, JSON.stringify(next), state);
          throw error;
        }
        const updated = { ...round, state: JSON.stringify(next) };
        const outcome = await finishBlackjack(updated, next, true);
        return res.json(blackjackView(updated, next, true, outcome?.result, outcome?.payout, outcome?.newBalance ?? newBalance));
      }

      if (action === "hit") {
        const next: BlackjackState = { ...state, player: [...state.player, state.deck[0]], deck: state.deck.slice(1) };
        if (!(await storage.casGameRoundState(round.id, round.state, next))) return res.status(409).json({ error: "Hand changed, try again" });
        const updated = { ...round, state: JSON.stringify(next) };
        if (handValue(next.player) > 21) {
          const outcome = await finishBlackjack(updated, next, false);
          return res.json(blackjackView(updated, next, true, outcome?.result, outcome?.payout, outcome?.newBalance));
        }
        if (handValue(next.player) === 21) {
          const outcome = await finishBlackjack(updated, next, true);
          return res.json(blackjackView(updated, next, true, outcome?.result, outcome?.payout, outcome?.newBalance));
        }
        return res.json(blackjackView(updated, next, false));
      }

      const outcome = await finishBlackjack(round, state, true);
      if (!outcome) return res.status(409).json({ error: "Hand already finished" });
      res.json(blackjackView(round, state, true, outcome.result, outcome.payout, outcome.newBalance));
    } catch (error) {
      sendError(res, error, `Blackjack ${action} error`);
    }
  };

  app.post("/api/games/blackjack/hit", blackjackAction("hit"));
  app.post("/api/games/blackjack/stand", blackjackAction("stand"));
  app.post("/api/games/blackjack/double", blackjackAction("double"));

  // ---------------- THE LUXE (bonus state on the server, G-06) ----------------
  app.post("/api/games/luxe/spin", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = z.object({
        amount: z.number().positive().optional(),
        isBonusSpin: z.boolean().optional().default(false),
        currency: currencyField,
      }).parse(req.body);

      let currency: Currency = data.currency;
      let betAmount: number;
      let stickyFrames: StickyFrame[] = [];
      let bonus: { round: GameRound; state: BonusState } | null = null;

      if (data.isBonusSpin) {
        bonus = await consumeFreeSpin(userId, "luxe_bonus");
        if (!bonus) return res.status(400).json({ error: "No free spins available" });
        currency = bonus.round.currency as Currency;
        betAmount = bonus.state.betAmount;
        stickyFrames = bonus.state.stickyFrames ?? [];
      } else {
        if (data.amount === undefined) throw new BetValidationError("Bet amount required");
        betAmount = data.amount;
        validateBetAmount("luxe", betAmount, currency);
      }

      const rtp = await getRtp("luxeRtpPercent");
      const playerShouldWin = secureRandom() < rtp;
      const spin = generateLuxeSpin(betAmount, playerShouldWin, stickyFrames, rtp >= 0.8);

      let payout = spin.totalPayout > 0 ? await applyWinLimit(betAmount, spin.totalPayout, currency) : 0;
      payout = roundMoney(payout);
      const isWin = payout > 0;

      let updatedStickyFrames: StickyFrame[] | null = null;
      if (bonus && isWin && stickyFrames.some((f) => f.canDouble)) {
        const maxFrameValue = rtp >= 0.8 ? 1000 : 10;
        updatedStickyFrames = stickyFrames.map((f) => ({ ...f, value: Math.min(f.value * 2, maxFrameValue) }));
      }

      const user = await settleInstantRound({
        userId, gameType: "luxe", currency, amount: betAmount, payout, chargeStake: !bonus,
        gameData: { bonusSpin: !!bonus, totalFrameMultiplier: spin.totalFrameMultiplier, scatterCount: spin.scatterCount },
      });

      if (bonus) {
        const next: BonusState = { ...bonus.state, stickyFrames: updatedStickyFrames ?? bonus.state.stickyFrames };
        await finishFreeSpinRoundIfDone(bonus.round, bonus.state, next);
      }

      let bonusTrigger: string | null = null;
      let freeSpinsAwarded = 0;
      let initialStickyFrames: StickyFrame[] = [];
      if (spin.scatterCount >= 3) {
        bonusTrigger = spin.scatterCount >= 5 ? "velvet_nights" : spin.scatterCount >= 4 ? "golden_hits" : "black_and_gold";
        freeSpinsAwarded = bonusTrigger === "velvet_nights" ? 14 : 10;
        initialStickyFrames = luxeBonusFrames(bonusTrigger as "velvet_nights" | "golden_hits" | "black_and_gold");
        await grantFreeSpins(userId, "luxe_bonus", currency, betAmount, freeSpinsAwarded, { stickyFrames: initialStickyFrames, bonusTrigger });
      }

      const remaining = (await storage.getActiveGameRound(userId, "luxe_bonus"));
      res.json({
        grid: spin.grid,
        isWin,
        multiplier: spin.totalFrameMultiplier,
        payout,
        newBalance: balanceOf(user, currency),
        winningCells: spin.winningCells,
        winningPaylines: spin.winningPaylines,
        scatterCount: spin.scatterCount,
        scatterPositions: spin.scatterPositions,
        bonusTrigger,
        freeSpinsAwarded,
        initialStickyFrames,
        updatedStickyFrames,
        freeSpinsRemaining: remaining ? parseState<BonusState>(remaining).remaining : 0,
        betAmount,
      });
    } catch (error) {
      sendError(res, error, "Luxe spin error");
    }
  });

  app.post("/api/games/luxe/buy-bonus", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = z.object({ betAmount: z.number().positive(), bonusType: z.enum(["regular", "super"]), currency: currencyField }).parse(req.body);
      validateBetAmount("luxe", data.betAmount, data.currency);

      if (await storage.getActiveGameRound(userId, "luxe_bonus")) {
        return res.status(409).json({ error: "Finish your free spins first" });
      }

      const bonusCost = roundMoney(data.betAmount * (data.bonusType === "super" ? 300 : 100));
      const bonusTrigger = data.bonusType === "super" ? "velvet_nights" : securePick(["golden_hits", "black_and_gold"] as const);
      const freeSpinsAwarded = bonusTrigger === "velvet_nights" ? 14 : 10;
      const initialStickyFrames = luxeBonusFrames(bonusTrigger);
      const state: BonusState = { remaining: freeSpinsAwarded, betAmount: data.betAmount, stickyFrames: initialStickyFrames, bonusTrigger };

      const { user } = await storage.startGameRound(userId, "luxe_bonus", data.currency, data.betAmount, state, bonusCost);
      await storage.createBet({
        odejs: userId, gameType: "luxe_bonus", currency: data.currency, amount: bonusCost, multiplier: 0, payout: 0, isWin: false,
        gameData: JSON.stringify({ bonusType: data.bonusType, betAmount: data.betAmount }),
      });

      res.json({
        success: true, bonusCost, newBalance: balanceOf(user, data.currency),
        bonusTrigger, freeSpinsAwarded, initialStickyFrames, betAmount: data.betAmount,
      });
    } catch (error) {
      sendError(res, error, "Luxe bonus buy error");
    }
  });

  // ---------------- EGYPT TREASURES (free spins on the server) ----------------
  app.post("/api/games/egypt/spin", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = z.object({ bet: z.number().positive().optional(), isFreeSpins: z.boolean().optional().default(false), currency: currencyField }).parse(req.body);

      let currency: Currency = data.currency;
      let bet: number;
      let bonus: { round: GameRound; state: BonusState } | null = null;
      if (data.isFreeSpins) {
        bonus = await consumeFreeSpin(userId, "egypt_freespins");
        if (!bonus) return res.status(400).json({ error: "No free spins available" });
        currency = bonus.round.currency as Currency;
        bet = bonus.state.betAmount;
      } else {
        if (data.bet === undefined) throw new BetValidationError("Bet amount required");
        bet = data.bet;
        validateBetAmount("egypt", bet, currency);
      }

      const settings = await storage.getSettings();
      const rtp = (settings.egyptRtpPercent ?? 45) / 100;
      const canWin = secureRandom() < rtp;
      const spin = generateEgyptSpin(bet, canWin);
      const payout = spin.totalWin > 0 ? await applyWinLimit(bet, spin.totalWin, currency) : 0;

      const user = await settleInstantRound({
        userId, gameType: "egypt", currency, amount: bet, payout, chargeStake: !bonus,
        gameData: { scatterCount: spin.scatterCount, freeSpin: !!bonus },
      });
      if (bonus) await finishFreeSpinRoundIfDone(bonus.round, bonus.state);

      let awardedFreeSpins = 0;
      if (spin.scatterCount >= 3) {
        awardedFreeSpins = 10;
        await grantFreeSpins(userId, "egypt_freespins", currency, bet, awardedFreeSpins);
      }
      const remaining = await storage.getActiveGameRound(userId, "egypt_freespins");

      res.json({
        grid: spin.grid,
        totalWin: payout,
        winCells: spin.winCells,
        scatterCount: spin.scatterCount,
        awardedFreeSpins,
        freeSpinsRemaining: remaining ? parseState<BonusState>(remaining).remaining : 0,
        miniSlot: spin.miniSlot,
        newBalance: balanceOf(user, currency),
      });
    } catch (error) {
      sendError(res, error, "Egypt spin error");
    }
  });

  // ---------------- MINEDROP (free-spin grid on the server) ----------------
  app.post("/api/games/minedrop/spin", async (req, res) => {
    try {
      const userId = getUserId(req);
      const data = z.object({
        bet: z.number().positive().optional(),
        isFreeSpins: z.boolean().optional().default(false),
        extraChance: z.boolean().optional().default(false),
        isBonusBuy: z.boolean().optional().default(false),
        currency: currencyField,
      }).parse(req.body);

      let currency: Currency = data.currency;
      let bet: number;
      let bonus: { round: GameRound; state: BonusState } | null = null;
      let storedGrid: MinedropBlock[][] | null = null;
      if (data.isFreeSpins) {
        bonus = await consumeFreeSpin(userId, "minedrop_freespins");
        if (!bonus) return res.status(400).json({ error: "No free spins available" });
        currency = bonus.round.currency as Currency;
        bet = bonus.state.betAmount;
        storedGrid = (bonus.state.grid as MinedropBlock[][] | undefined) ?? null;
      } else {
        if (data.bet === undefined) throw new BetValidationError("Bet amount required");
        bet = data.bet;
        validateBetAmount("minedrop", bet, currency);
      }

      const cost = bonus ? 0 : data.isBonusBuy ? bet * 100 : data.extraChance ? bet * 3 : bet;
      const settings = await storage.getSettings();
      const rtp = (settings.minedropRtpPercent ?? 45) / 100;
      const canWin = secureRandom() < rtp;
      const spin = generateMinedropSpin(bet, canWin, storedGrid, !bonus && data.extraChance, !bonus && data.isBonusBuy);
      const payout = spin.totalWin > 0 ? await applyWinLimit(Math.max(bet, cost), spin.totalWin, currency) : 0;

      const user = await settleInstantRound({
        userId, gameType: "minedrop", currency, amount: roundMoney(cost || bet), payout, chargeStake: !bonus,
        gameData: { scatterCount: spin.scatterCount, freeSpin: !!bonus, extraChance: data.extraChance, bonusBuy: data.isBonusBuy },
      });

      if (bonus) {
        await finishFreeSpinRoundIfDone(bonus.round, bonus.state, { ...bonus.state, grid: spin.blockGrid });
      }

      let awardedFreeSpins = 0;
      if (spin.scatterCount >= 3 && (canWin || (!bonus && data.isBonusBuy))) {
        awardedFreeSpins = 5 + (spin.scatterCount - 3); // bonus mode: 5 pickaxe spins on a kept grid
        await grantFreeSpins(userId, "minedrop_freespins", currency, bet, awardedFreeSpins, { grid: spin.blockGrid });
      }
      const remaining = await storage.getActiveGameRound(userId, "minedrop_freespins");

      res.json({
        topReel: spin.topReel,
        startGrid: spin.startGrid,
        blockGrid: spin.blockGrid,
        nextBlockGrid: !bonus && awardedFreeSpins === 0 ? generateMinedropGrid() : null,
        totalWin: payout,
        brokenBlocks: spin.brokenBlocks,
        chestMultipliers: spin.chestMultipliers,
        scatterCount: spin.scatterCount,
        awardedFreeSpins,
        freeSpinsRemaining: remaining ? parseState<BonusState>(remaining).remaining : 0,
        newBalance: balanceOf(user, currency),
      });
    } catch (error) {
      sendError(res, error, "Minedrop spin error");
    }
  });

  // Free spins left after a reload
  app.get("/api/games/free-spins", async (req, res) => {
    try {
      const userId = getUserId(req);
      const result: Record<string, { remaining: number; betAmount: number; stickyFrames?: StickyFrame[]; bonusTrigger?: string | null }> = {};
      for (const type of ["luxe_bonus", "egypt_freespins", "minedrop_freespins"]) {
        const round = await storage.getActiveGameRound(userId, type);
        if (round) {
          const state = parseState<BonusState>(round);
          result[type] = { remaining: state.remaining, betAmount: state.betAmount, stickyFrames: state.stickyFrames, bonusTrigger: state.bonusTrigger };
        }
      }
      res.json(result);
    } catch (error) {
      sendError(res, error, "Free spins status error");
    }
  });
}

// ============================================================================
// SLOT ENGINES
// ============================================================================

const LUXE_PAYLINES = [
  [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
  [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]],
  [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]],
  [[3, 0], [3, 1], [3, 2], [3, 3], [3, 4]],
  [[0, 0], [1, 1], [2, 2], [1, 3], [0, 4]],
  [[3, 0], [2, 1], [1, 2], [2, 3], [3, 4]],
  [[0, 0], [0, 1], [1, 2], [0, 3], [0, 4]],
  [[3, 0], [3, 1], [2, 2], [3, 3], [3, 4]],
  [[1, 0], [0, 1], [0, 2], [0, 3], [1, 4]],
  [[2, 0], [3, 1], [3, 2], [3, 3], [2, 4]],
  [[1, 0], [2, 1], [3, 2], [2, 3], [1, 4]],
  [[2, 0], [1, 1], [0, 2], [1, 3], [2, 4]],
  [[0, 0], [1, 1], [1, 2], [1, 3], [0, 4]],
  [[3, 0], [2, 1], [2, 2], [2, 3], [3, 4]],
];

const LUXE_SYMBOL_PAYOUTS = [
  [0, 0, 0.02, 0.05, 0.10],
  [0, 0, 0.02, 0.05, 0.10],
  [0, 0, 0.02, 0.05, 0.10],
  [0, 0, 0.02, 0.05, 0.10],
  [0, 0, 0.05, 0.20, 0.50],
  [0, 0, 0.10, 0.50, 1.50],
  [0, 0, 0.20, 1.00, 2.50],
  [0, 0, 1.00, 3.00, 10.00],
  [0, 0, 2.00, 5.00, 20.00],
  [0, 0, 2.00, 5.00, 20.00],
  [0, 0, 0, 0, 0],
];

interface LuxeCell { symbolIndex: number; hasFrame: boolean; frameType: string | null; frameValue: number; jackpotIndex: number }

function generateLuxeSpin(betAmount: number, playerShouldWin: boolean, stickyFrames: StickyFrame[], allowHighMultipliers: boolean) {
  const REGULAR_SYMBOL_COUNT = 9;
  const WILD_INDEX = 9;
  const SCATTER_INDEX = 10;
  const JACKPOTS = [25, 100, 500, 20000];
  const FRAME_SPAWN_RATE = 0.15;

  const weightedMultiplier = (): number => {
    const roll = secureRandom();
    if (allowHighMultipliers) {
      if (roll < 0.0003) return 100;
      if (roll < 0.0006) return 50;
      if (roll < 0.002) return 25;
    }
    if (roll < 0.015) return 10;
    if (roll < 0.04) return 9;
    if (roll < 0.08) return 8;
    if (roll < 0.15) return 7;
    if (roll < 0.25) return 6;
    if (roll < 0.40) return 5;
    if (roll < 0.55) return 4;
    if (roll < 0.75) return 3;
    return 2;
  };

  const randomSymbol = (): number => {
    const r = secureRandom();
    if (r < 0.02) return SCATTER_INDEX;
    if (r < 0.05) return WILD_INDEX;
    return secureInt(0, REGULAR_SYMBOL_COUNT);
  };

  const sticky = new Map(stickyFrames.map((f) => [`${f.row}-${f.col}`, f]));
  let forced: Set<string> = new Set();
  let forcedSymbol = -1;
  if (playerShouldWin) {
    forcedSymbol = secureInt(0, REGULAR_SYMBOL_COUNT);
    const winLength = 3 + secureInt(0, 3);
    const line = securePick(LUXE_PAYLINES);
    forced = new Set(line.slice(0, winLength).map(([r, c]) => `${r}-${c}`));
  }

  const grid: LuxeCell[][] = [];
  let totalFrameMultiplier = 0;
  for (let row = 0; row < LUXE_ROWS; row++) {
    const rowData: LuxeCell[] = [];
    for (let col = 0; col < LUXE_COLS; col++) {
      const key = `${row}-${col}`;
      const symbolIndex = forced.has(key) ? forcedSymbol : randomSymbol();
      const cell: LuxeCell = { symbolIndex, hasFrame: false, frameType: null, frameValue: 0, jackpotIndex: -1 };
      const frame = sticky.get(key);
      if (frame) {
        cell.hasFrame = true;
        cell.frameType = frame.type;
        cell.frameValue = frame.value;
        if (frame.type === "jackpot") cell.jackpotIndex = JACKPOTS.indexOf(frame.value);
      } else if (secureRandom() < FRAME_SPAWN_RATE) {
        cell.hasFrame = true;
        if (allowHighMultipliers && secureRandom() < 0.005) {
          const jp = secureRandom();
          cell.frameType = "jackpot";
          cell.jackpotIndex = jp < 0.70 ? 0 : jp < 0.95 ? 1 : jp < 0.995 ? 2 : 3;
          cell.frameValue = JACKPOTS[cell.jackpotIndex];
        } else {
          cell.frameType = "multiplier";
          cell.frameValue = weightedMultiplier();
        }
      }
      if (cell.frameType === "multiplier") totalFrameMultiplier += cell.frameValue;
      rowData.push(cell);
    }
    grid.push(rowData);
  }

  const scatterPositions: Array<{ row: number; col: number }> = [];
  grid.forEach((r, row) => r.forEach((cell, col) => { if (cell.symbolIndex === SCATTER_INDEX) scatterPositions.push({ row, col }); }));

  let totalPayout = 0;
  const winningCells: string[] = [];
  const winningPaylines: Array<{ symbolIndex: number; matchCount: number; payout: number }> = [];
  for (const line of LUXE_PAYLINES) {
    const first = grid[line[0][0]][line[0][1]];
    let base = first.symbolIndex;
    if (base === SCATTER_INDEX) continue;
    if (base === WILD_INDEX) {
      for (let i = 1; i < line.length; i++) {
        const s = grid[line[i][0]][line[i][1]].symbolIndex;
        if (s !== WILD_INDEX && s !== SCATTER_INDEX) { base = s; break; }
      }
    }
    let matchCount = 1;
    let lineMultiplier = first.frameType === "multiplier" ? first.frameValue : 0;
    const cells = [`${line[0][0]}-${line[0][1]}`];
    for (let i = 1; i < line.length; i++) {
      const cell = grid[line[i][0]][line[i][1]];
      if (cell.symbolIndex === SCATTER_INDEX) break;
      const match = base === WILD_INDEX ? cell.symbolIndex === WILD_INDEX : cell.symbolIndex === base || cell.symbolIndex === WILD_INDEX;
      if (!match) break;
      matchCount++;
      cells.push(`${line[i][0]}-${line[i][1]}`);
      if (cell.frameType === "multiplier") lineMultiplier += cell.frameValue;
    }
    if (matchCount >= 3) {
      const basePay = LUXE_SYMBOL_PAYOUTS[base][matchCount - 1] * betAmount;
      const linePay = lineMultiplier > 0 ? basePay * lineMultiplier : basePay;
      let jackpot = 0;
      for (const key of cells) {
        const [r, c] = key.split("-").map(Number);
        if (grid[r][c].frameType === "jackpot") jackpot += grid[r][c].frameValue * betAmount;
      }
      if (linePay + jackpot > 0) {
        totalPayout += linePay + jackpot;
        cells.forEach((c) => { if (!winningCells.includes(c)) winningCells.push(c); });
        winningPaylines.push({ symbolIndex: base, matchCount, payout: roundMoney(linePay + jackpot) });
      }
    }
  }

  return { grid, totalPayout: roundMoney(totalPayout), totalFrameMultiplier, winningCells, winningPaylines, scatterCount: scatterPositions.length, scatterPositions };
}

function generateEgyptSpin(bet: number, canWin: boolean) {
  const ROWS = 3;
  const REELS = 5;
  const grid: number[][] = [];
  let scatterCount = 0;
  for (let row = 0; row < ROWS; row++) {
    const rowData: number[] = [];
    for (let col = 0; col < REELS; col++) {
      const r = secureRandom();
      if (r < 0.025) { rowData.push(1); scatterCount++; }
      else if (r < 0.045) rowData.push(0);
      else rowData.push(secureInt(2, 8));
    }
    grid.push(rowData);
  }

  const PAYLINES = [
    [[1, 0], [1, 1], [1, 2], [1, 3], [1, 4]],
    [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
    [[2, 0], [2, 1], [2, 2], [2, 3], [2, 4]],
    [[0, 0], [1, 1], [2, 2], [1, 3], [0, 4]],
    [[2, 0], [1, 1], [0, 2], [1, 3], [2, 4]],
    [[0, 0], [0, 1], [1, 2], [0, 3], [0, 4]],
    [[2, 0], [2, 1], [1, 2], [2, 3], [2, 4]],
    [[1, 0], [0, 1], [0, 2], [0, 3], [1, 4]],
    [[1, 0], [2, 1], [2, 2], [2, 3], [1, 4]],
    [[0, 0], [1, 1], [1, 2], [1, 3], [0, 4]],
  ];
  const PAYOUTS = [
    [0, 0, 15, 50, 200], [0, 0, 3, 10, 50], [0, 0, 10, 30, 100], [0, 0, 10, 30, 100],
    [0, 0, 5, 20, 60], [0, 0, 4, 15, 40], [0, 0, 4, 15, 40], [0, 0, 3, 10, 25],
  ];

  let totalWin = 0;
  const winCells: string[] = [];
  for (const line of PAYLINES) {
    let first = -1;
    let count = 0;
    let wilds = 0;
    const cells: string[] = [];
    for (const [row, col] of line) {
      const s = grid[row][col];
      if (s === 1) continue;
      if (s === 0) { wilds++; count++; cells.push(`${row}-${col}`); }
      else if (first === -1) { first = s; count = wilds + 1; cells.push(`${row}-${col}`); }
      else if (s === first) { count++; cells.push(`${row}-${col}`); }
      else break;
    }
    if (count >= 3 && first >= 0 && PAYOUTS[first][count - 1] > 0) {
      totalWin += PAYOUTS[first][count - 1] * bet;
      winCells.push(...cells);
    }
  }

  if (!canWin) {
    totalWin = 0;
    winCells.length = 0;
  }

  const miniSymbols: [number, number, number] = [secureInt(1, 4), secureInt(1, 4), secureInt(1, 4)];
  let multiplier = 1;
  if (canWin && miniSymbols[0] === miniSymbols[1] && miniSymbols[1] === miniSymbols[2]) {
    multiplier = miniSymbols[0] === 1 ? 2 : miniSymbols[0] === 2 ? 3 : 5;
  }
  totalWin *= multiplier;

  return { grid, totalWin: roundMoney(totalWin), winCells: Array.from(new Set(winCells)), scatterCount, miniSlot: { symbols: miniSymbols, multiplier } };
}

interface MinedropBlock { type: number; durability: number; maxDurability: number; broken: boolean }

const BLOCK_DURABILITY = [1, 2, 4, 5, 6, 7];
const BLOCK_PAYOUTS = [0, 0.1, 1, 3, 5, 25];
const PICKAXE_HITS = [1, 2, 3, 5];

function generateMinedropGrid(): MinedropBlock[][] {
  const grid: MinedropBlock[][] = [];
  for (let row = 0; row < 6; row++) {
    const rowData: MinedropBlock[] = [];
    for (let col = 0; col < 5; col++) {
      const r = secureRandom();
      const type = r < 0.25 ? 0 : r < 0.50 ? 1 : r < 0.70 ? 2 : r < 0.85 ? 3 : r < 0.95 ? 4 : 5;
      rowData.push({ type, durability: BLOCK_DURABILITY[type], maxDurability: BLOCK_DURABILITY[type], broken: false });
    }
    grid.push(rowData);
  }
  return grid;
}

function generateMinedropSpin(bet: number, canWin: boolean, storedGrid: MinedropBlock[][] | null, extraChance: boolean, bonusBuy: boolean) {
  const blockGrid: MinedropBlock[][] = storedGrid ? storedGrid.map((r) => r.map((b) => ({ ...b }))) : generateMinedropGrid();
  // The grid the player sees before the pickaxes fall (the client animates from it)
  const startGrid: MinedropBlock[][] = blockGrid.map((r) => r.map((b) => ({ ...b })));
  const topReel: number[][] = [];
  let scatterCount = 0;
  const scatterChance = extraChance ? 0.10 : 0.02;
  const randomPickaxe = () => {
    const p = secureRandom();
    return p < 0.3 ? 0 : p < 0.6 ? 1 : p < 0.85 ? 2 : 3;
  };

  if (bonusBuy) {
    const forced = [[0, 0], [1, 2], [2, 4]];
    for (let row = 0; row < 3; row++) {
      const rowData: number[] = [];
      for (let col = 0; col < 5; col++) {
        if (forced.some(([r, c]) => r === row && c === col)) { rowData.push(6); scatterCount++; }
        else rowData.push(randomPickaxe());
      }
      topReel.push(rowData);
    }
  } else {
    for (let row = 0; row < 3; row++) {
      const rowData: number[] = [];
      for (let col = 0; col < 5; col++) {
        const r = secureRandom();
        let symbol: number;
        if (r < scatterChance) { symbol = 6; scatterCount++; }
        else if (r < scatterChance + 0.015) symbol = 5;
        else if (r < scatterChance + 0.03) symbol = 4;
        else if (r < scatterChance + 0.50) symbol = 7;
        else symbol = canWin ? randomPickaxe() : secureRandom() < 0.7 ? 0 : 1;
        rowData.push(symbol);
      }
      topReel.push(rowData);
    }
  }

  let totalWin = 0;
  const brokenBlocks: Array<{ row: number; col: number; payout: number; blockType: number }> = [];
  const chestMultipliers: Array<{ col: number; multiplier: number }> = [];
  const breakBlock = (row: number, col: number) => {
    const block = blockGrid[row][col];
    block.broken = true;
    block.durability = 0;
    const payout = BLOCK_PAYOUTS[block.type] * bet;
    totalWin += payout;
    brokenBlocks.push({ row, col, payout, blockType: block.type });
  };

  for (let col = 0; col < 5; col++) {
    const column = [0, 1, 2].map((row) => topReel[row][col]);
    const hasSpellbook = column.includes(4);
    const hasTnt = column.includes(5);
    let totalHits = column.filter((s) => s <= 3).reduce((sum, s) => sum + (hasSpellbook ? 5 : PICKAXE_HITS[s]), 0);

    if (hasTnt) {
      for (let row = 0; row < 6; row++) {
        if (!blockGrid[row][col].broken) {
          breakBlock(row, col);
          if (col > 0 && !blockGrid[row][col - 1].broken) breakBlock(row, col - 1);
          if (col < 4 && !blockGrid[row][col + 1].broken) breakBlock(row, col + 1);
          break;
        }
      }
    }

    for (let row = 0; row < 6 && totalHits > 0; row++) {
      const block = blockGrid[row][col];
      if (block.broken) continue;
      if (totalHits >= block.durability) {
        totalHits -= block.durability;
        breakBlock(row, col);
      } else {
        block.durability -= totalHits;
        totalHits = 0;
      }
    }

    if (blockGrid.every((r) => r[col].broken)) {
      const m = secureRandom();
      const multiplier = m < 0.5 ? 2 : m < 0.75 ? 3 : m < 0.9 ? 5 : m < 0.97 ? 10 : m < 0.995 ? 50 : 100;
      chestMultipliers.push({ col, multiplier });
    }
  }

  totalWin *= chestMultipliers.reduce((product, c) => product * c.multiplier, 1);
  if (!canWin && totalWin > bet) {
    const reduced = Math.min(totalWin * 0.1, bet * 0.5);
    // Scale the per-block amounts too, so what the player sees adds up to what is paid
    const k = reduced / totalWin;
    for (const b of brokenBlocks) b.payout = roundMoney(b.payout * k);
    totalWin = reduced;
  }
  for (const b of brokenBlocks) b.payout = roundMoney(b.payout);

  return { topReel, startGrid, blockGrid, totalWin: roundMoney(totalWin), brokenBlocks, chestMultipliers, scatterCount };
}
