import type { Express } from "express";
import { createServer, type Server } from "http";
import { z } from "zod";
import path from "path";
import fs from "fs";
import multer from "multer";
import { gamesConfig, DAILY_WHEEL_SEGMENTS, SPIN_GO_ENABLED, spinGoConfigs, roundMoney } from "@shared/schema";
import { storage, DatabaseStorage, STARS_PER_USD, clampLimit } from "./storage";
import { gameSocket } from "./websocket";
import { getBot, createStarsInvoiceLink, initStarsPaymentHandlers, queueBroadcast, sendPromotionalMessage } from "./telegramBot";
import {
  authenticate, checkAdmin, requireSelf, createSessionToken, verifyTelegramInitData, getBotToken, isDevLoginAllowed,
} from "./auth";
import { registerGameRoutes } from "./games";
import { registerGiftRoutes, claimUnclaimedGifts } from "./gifts";
import { startGiftMarketSync } from "./giftMarket";
import { registerRegularGiftImages, startRegularGifts } from "./regularGifts";
import { sendError } from "./gameSettlement";
import { secureRandom } from "./rng";
import { getPokerManager } from "./poker/gameManager";

const UPLOAD_DIR = path.join(process.cwd(), "uploads/broadcast");

const broadcastUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, "");
      cb(null, `broadcast_${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(png|jpe?g|gif|webp)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error("Only images allowed"));
  },
});

function adminIds(): Set<string> {
  return new Set((process.env.ADMIN_TELEGRAM_IDS || "").split(",").map((s) => s.trim()).filter(Boolean));
}

function defaultBroadcastPhoto(): string | undefined {
  const candidates = [
    "attached_assets/IMG_7891_1766156100514.jpeg",
    "attached_assets/generated_images/pile_of_money_casino_style.png",
  ].map((p) => path.join(process.cwd(), p));
  return candidates.find((p) => fs.existsSync(p));
}

export async function registerRoutes(app: Express): Promise<Server> {
  // TON Connect manifest built for the domain the app is actually served from (no foreign domains).
  app.get("/tonconnect-manifest.json", (req, res) => {
    const configured = process.env.MINI_APP_URL?.replace(/\/+$/, "");
    const origin = configured || `${req.protocol}://${req.get("host")}`;
    res.json({
      url: origin,
      name: process.env.APP_NAME || "GRAND STAKE",
      iconUrl: `${origin}/favicon.png`,
    });
  });

  // Every /api route goes through the session check (A-01).
  app.use("/api", authenticate);
  // Every admin route requires a DB admin (A-03, S-03).
  app.use("/api/admin", checkAdmin);

  // ============ AUTH ============

  app.post("/api/auth/telegram", async (req, res) => {
    try {
      const { initData } = z.object({ initData: z.string().min(1).max(4096) }).parse(req.body);
      const botToken = getBotToken();
      if (!botToken) return res.status(503).json({ error: "Telegram auth is not configured" });

      const verified = verifyTelegramInitData(initData, botToken);
      if (!verified) return res.status(401).json({ error: "Invalid Telegram data" });

      const tg = verified.user;
      const telegramId = String(tg.id);
      const existed = !!(await storage.getUserByTelegramId(telegramId));
      let user = await storage.upsertTelegramUser({
        telegramId,
        username: tg.username ?? null,
        firstName: tg.first_name ?? null,
        lastName: tg.last_name ?? null,
        photoUrl: tg.photo_url ?? null,
        isAdmin: adminIds().has(telegramId),
      });

      // Referral link: t.me/bot?startapp=<referralCode>
      if (!existed && verified.startParam) {
        try {
          user = await storage.applyReferral(user.id, verified.startParam);
        } catch {
          // invalid or own code: ignore silently
        }
      }

      // NFT gifts this player sent before opening the app for the first time
      await claimUnclaimedGifts(user).catch((e) => console.error("Claim gifts error:", e));

      res.json({ token: createSessionToken(user.id), user });
    } catch (error) {
      sendError(res, error, "Telegram auth error");
    }
  });

  // A-06: local development only (NODE_ENV != production AND ALLOW_DEV_LOGIN=true)
  app.post("/api/auth/dev", async (req, res) => {
    try {
      if (!isDevLoginAllowed()) return res.status(404).json({ error: "Not found" });
      const { username } = z.object({ username: z.string().regex(/^[a-zA-Z0-9_]{3,32}$/) }).parse(req.body);
      const user = await storage.upsertTelegramUser({
        telegramId: `dev_${username}`,
        username,
        firstName: username,
        lastName: null,
        photoUrl: null,
      });
      res.json({ token: createSessionToken(user.id), user });
    } catch (error) {
      sendError(res, error, "Dev auth error");
    }
  });

  app.get("/api/auth/me", async (req, res) => {
    try {
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(401).json({ error: "Unauthorized" });
      res.json(user);
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ USERS ============

  app.get("/api/users/:id", requireSelf("id"), async (req, res) => {
    try {
      const user = await storage.getUser(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/users/:id/referral-code", requireSelf("id"), async (req, res) => {
    try {
      const user = await storage.getUser(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      if (user.referralCode) return res.json({ referralCode: user.referralCode });
      const code = `REF${user.telegramId.replace(/\D/g, "").slice(-6)}${Date.now().toString(36).slice(-4).toUpperCase()}`;
      const updated = await storage.ensureReferralCode(user.id, code);
      res.json({ referralCode: updated?.referralCode ?? code, user: updated });
    } catch (error) {
      sendError(res, error, "Referral code error");
    }
  });

  app.post("/api/users/:id/apply-referral", requireSelf("id"), async (req, res) => {
    try {
      const { referralCode } = z.object({ referralCode: z.string().min(1).max(64) }).parse(req.body);
      const user = await storage.applyReferral(req.params.id, referralCode.trim());
      const bonus = DatabaseStorage.REFERRAL_BONUS;
      res.json({ success: true, bonus, message: `You received ${bonus} Stars bonus!`, user });
    } catch (error) {
      sendError(res, error, "Apply referral error");
    }
  });

  app.get("/api/users/:id/referral-stats", requireSelf("id"), async (req, res) => {
    try {
      const user = await storage.getUser(req.params.id);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json({
        referralCode: user.referralCode,
        referralCount: user.referralCount || 0,
        referralBalance: user.referralBalance || 0,
        totalEarned: user.referralEarned || 0, // D-05: real earnings, not count * 5
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/users/:id/withdraw-referral", requireSelf("id"), async (req, res) => {
    try {
      const result = await storage.withdrawReferralBalance(req.params.id);
      if (!result.success) {
        return res.status(400).json({ error: result.error, errorRu: "Минимум 500 ★ для перевода реферального баланса" });
      }
      res.json({
        success: true,
        newBalance: result.newBalance,
        newReferralBalance: result.newReferralBalance,
        message: "Referral balance transferred to main balance",
        messageRu: "Реферальный баланс переведён на основной счёт",
      });
    } catch (error) {
      sendError(res, error, "Withdraw referral error");
    }
  });

  app.get("/api/users/:userId/bets", requireSelf("userId"), async (req, res) => {
    try {
      res.json(await storage.getUserBets(req.params.userId, clampLimit(req.query.limit, 10)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/users/:id/heartbeat", requireSelf("id"), async (req, res) => {
    try {
      await storage.updateLastSeen(req.params.id);
      res.json({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/users/:id/preferred-currency", requireSelf("id"), async (req, res) => {
    try {
      const { currency } = z.object({ currency: z.enum(["usd", "stars"]) }).parse(req.body);
      const user = await storage.updateUserPreferredCurrency(req.params.id, currency);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ PUBLIC INFO ============

  app.get("/api/games", (_req, res) => {
    res.json(gamesConfig);
  });

  app.get("/api/bets/recent", async (req, res) => {
    try {
      res.json(await storage.getRecentBets(clampLimit(req.query.limit, 20, 50)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/stats/online", (_req, res) => {
    res.json(gameSocket.getStats());
  });

  app.get("/api/games-status", async (_req, res) => {
    try {
      const settings = await storage.getSettings();
      res.json({ disabled: settings.gamesDisabled || false, message: settings.gamesDisabledMessage || null });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/deposit-addresses", async (_req, res) => {
    try {
      const settings = await storage.getSettings();
      res.json({ ton: settings.depositAddressTon || null, trc20: settings.depositAddressTrc20 || null });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/settings/public", async (_req, res) => {
    try {
      const settings = await storage.getSettings();
      res.json({ telegramChannelLink: settings.telegramChannelLink || null });
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ GAMES ============

  registerGameRoutes(app);
  registerGiftRoutes(app);
  registerRegularGiftImages(app);
  startGiftMarketSync();
  startRegularGifts();

  // ============ WALLET ============

  app.post("/api/wallet/connect", async (req, res) => {
    try {
      const { walletAddress } = z.object({ walletAddress: z.string().trim().min(10).max(128) }).parse(req.body);
      await storage.updateUserWallet(req.userId!, walletAddress);
      res.json({ success: true, walletAddress });
    } catch (error) {
      sendError(res, error, "Wallet connect error");
    }
  });

  // G-03: a deposit is only a claim; the balance is credited after an admin verifies the transaction.
  app.post("/api/wallet/deposit", async (req, res) => {
    try {
      const data = z.object({
        amount: z.number().positive().max(1_000_000),
        txHash: z.string().trim().min(16, "Неверный хэш транзакции: от 16 символов").max(128, "Неверный хэш транзакции").regex(/^[A-Za-z0-9_\-:+/=]+$/, "Неверный хэш транзакции: только латиница и цифры"),
        network: z.enum(["ton", "trc20"]).optional().default("ton"),
      }).parse(req.body);
      const settings = await storage.getSettings();
      const address = data.network === "ton" ? settings.depositAddressTon : settings.depositAddressTrc20;
      if (!address) return res.status(400).json({ error: "Deposits for this network are not available" });

      const deposit = await storage.createDeposit(req.userId!, data.network, roundMoney(data.amount), data.txHash);
      res.json({ success: true, pending: true, deposit });
    } catch (error) {
      sendError(res, error, "Deposit error");
    }
  });

  app.get("/api/wallet/deposits", async (req, res) => {
    try {
      res.json(await storage.getUserDeposits(req.userId!));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/wallet/withdraw", async (req, res) => {
    try {
      // The player withdraws Stars; the payout is made in crypto at STARS_PER_USD
      const MIN_WITHDRAW_STARS = 10 * STARS_PER_USD;
      const data = z.object({
        amount: z.number().int().min(MIN_WITHDRAW_STARS, `Минимальная сумма вывода: ${MIN_WITHDRAW_STARS} ★ (10 USDT)`).max(5_000_000),
        walletAddress: z.string().trim().min(10, "Укажите полный адрес кошелька (от 10 символов)").max(128, "Слишком длинный адрес"),
        network: z.string().trim().min(2, "Выберите сеть для вывода").max(20).regex(/^[A-Za-z0-9 ()-]+$/, "Выберите сеть для вывода"),
      }).parse(req.body);

      const MIN_WAGER_FOR_WITHDRAWAL = 20; // USD = 1000 ★
      const totalWagered = await storage.getTotalWagered(req.userId!);
      if (totalWagered < MIN_WAGER_FOR_WITHDRAWAL) {
        return res.status(400).json({
          error: `Для вывода нужно сделать ставок минимум на ${MIN_WAGER_FOR_WITHDRAWAL * STARS_PER_USD} ★. Сейчас: ${Math.floor(totalWagered * STARS_PER_USD)} ★`,
        });
      }

      const { withdrawal, user } = await storage.requestWithdrawal(req.userId!, data.amount, `[${data.network}] ${data.walletAddress}`);
      res.json({ success: true, withdrawal, payoutUsd: withdrawal.amount, newBalance: user.starsBalance });
    } catch (error) {
      sendError(res, error, "Withdrawal error");
    }
  });

  app.get("/api/wallet/withdrawals/:odejs", requireSelf("odejs"), async (req, res) => {
    try {
      res.json(await storage.getUserWithdrawals(req.params.odejs));
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ TELEGRAM STARS ============

  initStarsPaymentHandlers(async (userId, amount, chargeId) => {
    const user = await storage.getUser(userId);
    if (!user) return false;
    return storage.recordStarsPayment(userId, amount, chargeId);
  });

  app.post("/api/stars/create-invoice", async (req, res) => {
    try {
      const { amount } = z.object({ amount: z.number().int().min(1).max(100_000) }).parse(req.body);
      const invoiceLink = await createStarsInvoiceLink(amount, req.userId!);
      res.json({ invoiceLink });
    } catch (error) {
      sendError(res, error, "Create Stars invoice error");
    }
  });

  app.get("/api/stars/balance/:odejs", requireSelf("odejs"), async (req, res) => {
    try {
      const user = await storage.getUser(req.params.odejs);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json({ balance: user.starsBalance || 0 });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Moves a leftover USD balance (from before Stars became the main currency) to Stars.
  app.post("/api/wallet/convert-usd", async (req, res) => {
    try {
      const user = await storage.convertUsdToStars(req.userId!);
      res.json({ success: true, newStarsBalance: user.starsBalance, newUsdBalance: user.balance });
    } catch (error) {
      sendError(res, error, "USD conversion error");
    }
  });

  // ============ DAILY WHEEL (S-11: one shared segment table) ============

  app.get("/api/wheel/status/:odejs", requireSelf("odejs"), async (req, res) => {
    try {
      const user = await storage.getUser(req.params.odejs);
      if (!user) return res.status(404).json({ error: "User not found" });
      if (!user.lastWheelSpin) return res.json({ canSpin: true, nextSpinAt: null });
      const next = new Date(new Date(user.lastWheelSpin).getTime() + 24 * 60 * 60 * 1000);
      if (next.getTime() <= Date.now()) return res.json({ canSpin: true, nextSpinAt: null });
      res.json({ canSpin: false, nextSpinAt: next.toISOString() });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/wheel/spin", async (req, res) => {
    try {
      const totalWeight = DAILY_WHEEL_SEGMENTS.reduce((s, seg) => s + seg.weight, 0);
      let roll = secureRandom() * totalWeight;
      let segmentIndex = DAILY_WHEEL_SEGMENTS.length - 1;
      for (let i = 0; i < DAILY_WHEEL_SEGMENTS.length; i++) {
        roll -= DAILY_WHEEL_SEGMENTS[i].weight;
        if (roll < 0) { segmentIndex = i; break; }
      }
      const prize = DAILY_WHEEL_SEGMENTS[segmentIndex].prize;
      const result = await storage.spinWheel(req.userId!, prize);
      if (!result.success) {
        return res.status(400).json({ error: result.error, nextSpinAt: result.nextSpinAt?.toISOString() });
      }
      res.json({ success: true, prize, segmentIndex, newBalance: result.user?.starsBalance });
    } catch (error) {
      sendError(res, error, "Wheel spin error");
    }
  });

  // ============ PROMO CODES ============

  app.post("/api/promo/apply", async (req, res) => {
    try {
      const { code } = z.object({ code: z.string().trim().min(1, "Введите промокод").max(64) }).parse(req.body);
      const { promo, user } = await storage.applyPromoCode(req.userId!, code.toUpperCase());
      res.json({
        success: true,
        bonus: promo.bonusAmount,
        rewardType: "stars",
        newBalance: user.starsBalance,
        newStarsBalance: user.starsBalance,
      });
    } catch (error) {
      sendError(res, error, "Promo code error");
    }
  });

  // ============ VIP CHAT ============

  const CHAT_MESSAGE_LIMIT = 200;
  const CHAT_RATE_LIMIT_MS = 60 * 1000;

  app.get("/api/chat/messages", async (_req, res) => {
    try {
      const messages = await storage.getChatMessages(100);
      res.json(messages.reverse());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/chat/messages", async (req, res) => {
    try {
      const { message } = z.object({ message: z.string() }).parse(req.body);
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });

      const isAdminUser = user.isAdmin === true;
      if (!user.isVip && !isAdminUser) {
        return res.status(403).json({
          error: "VIP only",
          errorRu: "Чат доступен только для VIP игроков. Сделайте депозит, чтобы получить VIP статус!",
        });
      }
      const text = message.trim();
      if (!text) return res.status(400).json({ error: "Message cannot be empty" });
      if (text.length > CHAT_MESSAGE_LIMIT) {
        return res.status(400).json({ error: "Message too long", errorRu: `Максимум ${CHAT_MESSAGE_LIMIT} символов` });
      }
      if (!isAdminUser) {
        const last = await storage.getLastUserMessage(user.id);
        if (last?.createdAt) {
          const since = Date.now() - new Date(last.createdAt).getTime();
          if (since < CHAT_RATE_LIMIT_MS) {
            const remainingSeconds = Math.ceil((CHAT_RATE_LIMIT_MS - since) / 1000);
            return res.status(429).json({ error: "Rate limit", errorRu: `Подождите ${remainingSeconds} сек.`, remainingSeconds });
          }
        }
      }
      const created = await storage.createChatMessage({
        odejs: user.id,
        username: user.username,
        firstName: user.firstName,
        vipTier: user.vipTier,
        isAdmin: isAdminUser,
        message: text,
      });
      res.json(created);
    } catch (error) {
      sendError(res, error, "Send chat message error");
    }
  });

  // ============ ADMIN ============

  const adminId = (req: Express["request"]) => req.adminUser!.id;

  app.get("/api/admin/settings", async (_req, res) => {
    try {
      res.json(await storage.getSettings());
    } catch (error) {
      sendError(res, error);
    }
  });

  const percentBody = (field: string) => z.object({ [field]: z.number().min(0).max(100) });

  app.post("/api/admin/settings/winrate", async (req, res) => {
    try {
      const { winRatePercent } = percentBody("winRatePercent").parse(req.body) as { winRatePercent: number };
      res.json(await storage.updateWinRate(winRatePercent, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/luxe-rtp", async (req, res) => {
    try {
      const { luxeRtpPercent } = percentBody("luxeRtpPercent").parse(req.body) as { luxeRtpPercent: number };
      res.json(await storage.updateLuxeRtp(luxeRtpPercent, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/minedrop-rtp", async (req, res) => {
    try {
      const { minedropRtpPercent } = percentBody("minedropRtpPercent").parse(req.body) as { minedropRtpPercent: number };
      res.json(await storage.updateMinedropRtp(minedropRtpPercent, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/win-limits", async (req, res) => {
    try {
      const data = z.object({
        winLimitEnabled: z.boolean().optional(),
        maxWinMultiplier: z.number().min(1).max(1000).optional(),
        maxAbsoluteWin: z.number().min(1).max(10000).optional(),
        lossRecoveryPercent: z.number().min(0).max(100).optional(),
      }).parse(req.body);
      res.json(await storage.updateWinLimitSettings(data, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/poker-bots", async (req, res) => {
    try {
      const style = z.enum(["aggressive", "tight", "balanced"]).optional();
      const name = z.string().trim().min(1).max(32).optional();
      const data = z.object({
        pokerBotsEnabled: z.boolean().optional(),
        pokerBotJoinMode: z.enum(["wait_for_player", "join_active"]).optional(),
        pokerBot1Name: name, pokerBot2Name: name, pokerBot3Name: name,
        pokerBot1Style: style, pokerBot2Style: style, pokerBot3Style: style,
        pokerBot1Enabled: z.boolean().optional(), pokerBot2Enabled: z.boolean().optional(), pokerBot3Enabled: z.boolean().optional(),
        pokerBotWinRate: z.number().min(0).max(100).optional(),
      }).parse(req.body);
      res.json(await storage.updatePokerBotSettings(data, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/deposit-link", async (req, res) => {
    try {
      const { depositLink } = z.object({ depositLink: z.string().max(512).optional().default("") }).parse(req.body);
      res.json(await storage.updateDepositLink(depositLink, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/deposit-addresses", async (req, res) => {
    try {
      const data = z.object({ ton: z.string().max(128).nullable().optional(), trc20: z.string().max(128).nullable().optional() }).parse(req.body);
      res.json(await storage.updateDepositAddresses(data.ton?.trim() || null, data.trc20?.trim() || null, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/telegram-channel", async (req, res) => {
    try {
      const { link } = z.object({ link: z.string().max(256).nullable().optional() }).parse(req.body);
      res.json(await storage.updateTelegramChannelLink(link?.trim() || null, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/settings/games-disabled", async (req, res) => {
    try {
      const data = z.object({ disabled: z.boolean(), message: z.string().max(500).nullable().optional() }).parse(req.body);
      res.json(await storage.updateGamesDisabled(data.disabled, data.message || null, adminId(req)));
    } catch (error) {
      sendError(res, error);
    }
  });

  // Withdrawals
  app.get("/api/admin/withdrawals", async (_req, res) => {
    try {
      const pending = await storage.getPendingWithdrawals();
      const enriched = await Promise.all(pending.map(async (w) => {
        const user = await storage.getUser(w.odejs);
        return { ...w, user: user ? { username: user.username, firstName: user.firstName } : null };
      }));
      res.json(enriched);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/withdrawals/all", async (_req, res) => {
    try {
      res.json(await storage.getAllWithdrawals());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/withdrawals/:id/process", async (req, res) => {
    try {
      const { status } = z.object({ status: z.enum(["approved", "rejected"]) }).parse(req.body);
      const withdrawal = await storage.processWithdrawal(req.params.id, status, adminId(req));
      if (!withdrawal) return res.status(409).json({ error: "Withdrawal not found or already processed" });
      res.json(withdrawal);
    } catch (error) {
      sendError(res, error, "Process withdrawal error");
    }
  });

  // Deposits (G-03)
  app.get("/api/admin/deposits", async (req, res) => {
    try {
      const status = typeof req.query.status === "string" ? req.query.status : undefined;
      const list = await storage.getDeposits(status);
      const enriched = await Promise.all(list.map(async (d) => {
        const user = await storage.getUser(d.odejs);
        return { ...d, user: user ? { username: user.username, firstName: user.firstName, telegramId: user.telegramId } : null };
      }));
      res.json(enriched);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/deposits/:id/process", async (req, res) => {
    try {
      const data = z.object({ approve: z.boolean(), amount: z.number().positive().optional() }).parse(req.body);
      const deposit = await storage.processCryptoDeposit(req.params.id, data.approve, adminId(req), data.amount);
      if (!deposit) return res.status(409).json({ error: "Deposit not found or already processed" });
      res.json(deposit);
    } catch (error) {
      sendError(res, error, "Process deposit error");
    }
  });

  // Users
  app.get("/api/admin/users", async (_req, res) => {
    try {
      res.json(await storage.getAllUsers());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/users/active", async (_req, res) => {
    try {
      res.json(await storage.getRecentlyActiveUsers());
    } catch (error) {
      sendError(res, error);
    }
  });

  // S-02: static path declared before /:id
  app.delete("/api/admin/users/guests", async (_req, res) => {
    try {
      const guests = (await storage.getAllUsers()).filter((u) => u.username?.startsWith("guest_") || u.firstName === "Guest");
      let deletedCount = 0;
      for (const guest of guests) {
        if (await storage.deleteUser(guest.id)) deletedCount++;
      }
      res.json({ success: true, deletedCount, message: `Deleted ${deletedCount} guest users` });
    } catch (error) {
      sendError(res, error, "Delete guests error");
    }
  });

  app.delete("/api/admin/users/:id", async (req, res) => {
    try {
      if (req.params.id === adminId(req)) return res.status(400).json({ error: "You cannot delete yourself" });
      const success = await storage.deleteUser(req.params.id);
      if (!success) return res.status(404).json({ error: "User not found" });
      res.json({ success: true, message: "User deleted successfully" });
    } catch (error) {
      sendError(res, error, "Delete user error");
    }
  });

  // D-07: absolute admin correction, recorded in history; only a positive delta can count as a deposit.
  app.post("/api/admin/users/:id/balance", async (req, res) => {
    try {
      const data = z.object({ balance: z.number().min(0).max(10_000_000), isDeposit: z.boolean().optional() }).parse(req.body);
      const before = await storage.getUser(req.params.id);
      if (!before) return res.status(404).json({ error: "User not found" });
      const user = await storage.adminSetBalance(req.params.id, data.balance, "usd", adminId(req));
      const delta = roundMoney(data.balance - before.balance);
      if (data.isDeposit && delta > 0) await storage.recordDepositTotals(req.params.id, delta);
      res.json(await storage.getUser(user.id));
    } catch (error) {
      sendError(res, error, "Admin balance error");
    }
  });

  app.post("/api/admin/users/:id/stars-balance", async (req, res) => {
    try {
      const { starsBalance } = z.object({ starsBalance: z.number().int().min(0).max(100_000_000) }).parse(req.body);
      res.json(await storage.adminSetBalance(req.params.id, starsBalance, "stars", adminId(req)));
    } catch (error) {
      sendError(res, error, "Admin stars balance error");
    }
  });

  app.post("/api/admin/users/:id/admin", async (req, res) => {
    try {
      const { isAdmin } = z.object({ isAdmin: z.boolean() }).parse(req.body);
      if (req.params.id === adminId(req) && !isAdmin) return res.status(400).json({ error: "You cannot remove your own admin rights" });
      const user = await storage.updateUserAdmin(req.params.id, isAdmin);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/users/:id/vip-tier", async (req, res) => {
    try {
      const { vipTier } = z.object({ vipTier: z.enum(["none", "gold", "diamond", "godOfWin"]) }).parse(req.body);
      const user = await storage.updateUserVipTier(req.params.id, vipTier);
      if (!user) return res.status(404).json({ error: "User not found" });
      res.json(user);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/users/:id/bets", async (req, res) => {
    try {
      res.json(await storage.getUserBets(req.params.id, clampLimit(req.query.limit, 50)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/users/:id/balance-history", async (req, res) => {
    try {
      res.json(await storage.getBalanceHistory(req.params.id, clampLimit(req.query.limit, 50)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/users/:id/withdrawals", async (req, res) => {
    try {
      res.json(await storage.getUserWithdrawals(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/bets", async (req, res) => {
    try {
      res.json(await storage.getRecentBets(clampLimit(req.query.limit, 100)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/balance-history", async (req, res) => {
    try {
      res.json(await storage.getAllBalanceHistory(clampLimit(req.query.limit, 100)));
    } catch (error) {
      sendError(res, error);
    }
  });

  // Promo codes
  app.get("/api/admin/promo-codes", async (_req, res) => {
    try {
      res.json(await storage.getAllPromoCodes());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/promo-codes", async (req, res) => {
    try {
      const data = z.object({
        code: z.string().trim().min(2).max(32).regex(/^[A-Za-z0-9_-]+$/),
        bonusAmount: z.number().positive().max(100_000),
        maxUses: z.number().int().min(0).optional().default(0),
        rewardType: z.enum(["usd", "stars"]).optional().default("usd"),
      }).parse(req.body);
      const promo = await storage.createPromoCode({
        code: data.code.toUpperCase(),
        bonusAmount: data.bonusAmount,
        rewardType: data.rewardType,
        maxUses: data.maxUses,
        isActive: true,
        createdBy: adminId(req),
      });
      res.json(promo);
    } catch (error) {
      sendError(res, error, "Create promo error");
    }
  });

  // Chat moderation
  app.get("/api/admin/chat", async (_req, res) => {
    try {
      res.json(await storage.getChatMessages(100));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.delete("/api/admin/chat/:messageId", async (req, res) => {
    try {
      const deleted = await storage.deleteChatMessage(req.params.messageId);
      if (!deleted) return res.status(404).json({ error: "Message not found" });
      res.json({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  });

  // Broadcast (T-03: runs in the background with throttling)
  app.post("/api/admin/broadcast/upload-photo", broadcastUpload.single("photo"), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No photo uploaded" });
    res.json({ success: true, photoId: req.file.filename });
  });

  const resolvePhoto = (customPhotoId: unknown, withPhoto: unknown): string | undefined | null => {
    if (typeof customPhotoId === "string" && customPhotoId) {
      if (!/^broadcast_\d+\.(png|jpe?g|gif|webp)$/i.test(customPhotoId)) return null;
      const candidate = path.join(UPLOAD_DIR, customPhotoId);
      return fs.existsSync(candidate) ? candidate : null;
    }
    return withPhoto ? defaultBroadcastPhoto() : undefined;
  };

  app.post("/api/admin/broadcast", async (req, res) => {
    try {
      const data = z.object({
        message: z.string().trim().min(1).max(2000),
        withPhoto: z.boolean().optional(),
        customPhotoId: z.string().optional(),
      }).parse(req.body);
      if (!getBot()) return res.status(503).json({ error: "Telegram bot not initialized" });

      const photoPath = resolvePhoto(data.customPhotoId, data.withPhoto);
      if (photoPath === null) return res.status(400).json({ error: "Photo not found" });

      const telegramIds = (await storage.getAllUsers())
        .map((u) => u.telegramId)
        .filter((id): id is string => !!id && /^\d+$/.test(id));
      if (telegramIds.length === 0) return res.status(400).json({ error: "No users to send to" });

      const job = queueBroadcast(telegramIds, data.message, photoPath);
      res.json({ success: true, queued: true, total: telegramIds.length, jobId: job.id });
    } catch (error) {
      sendError(res, error, "Broadcast error");
    }
  });

  app.post("/api/admin/broadcast/test", async (req, res) => {
    try {
      const data = z.object({ telegramId: z.string().regex(/^\d+$/), message: z.string().trim().min(1).max(2000), withPhoto: z.boolean().optional() }).parse(req.body);
      if (!getBot()) return res.status(503).json({ error: "Telegram bot not initialized" });
      const results = await sendPromotionalMessage([data.telegramId], data.message, data.withPhoto ? defaultBroadcastPhoto() : undefined);
      res.json({ success: results[0]?.success, error: results[0]?.error });
    } catch (error) {
      sendError(res, error, "Test broadcast error");
    }
  });

  // ============ POKER ============

  app.get("/api/poker/tables", async (_req, res) => {
    try {
      res.json(await storage.getPokerTables());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/poker/tables/:id", async (req, res) => {
    try {
      const table = await storage.getPokerTable(req.params.id);
      if (!table) return res.status(404).json({ error: "Table not found" });
      res.json(table);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/poker/my-seats/:odejs", requireSelf("odejs"), async (req, res) => {
    try {
      res.json(await storage.getPlayerSeats(req.params.odejs));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/poker/tables/:id/sit", async (req, res) => {
    try {
      const odejs = req.userId!;
      const data = z.object({ buyIn: z.number().positive(), seatNumber: z.number().int().min(0).optional().nullable() }).parse(req.body);
      const table = await storage.getPokerTable(req.params.id);
      if (!table || !table.isActive) return res.status(404).json({ error: "Table not found" });
      if (data.buyIn < table.minBuyIn || data.buyIn > table.maxBuyIn) return res.status(400).json({ error: "Invalid buy-in amount" });

      const user = await storage.getUser(odejs);
      if (!user) return res.status(404).json({ error: "User not found" });

      const taken = new Set((await storage.getTableSeats(table.id)).map((s) => s.seatNumber));
      let targetSeat = data.seatNumber ?? undefined;
      if (targetSeat === undefined) {
        for (let i = 0; i < table.maxSeats; i++) if (!taken.has(i)) { targetSeat = i; break; }
      }
      if (targetSeat === undefined) return res.status(400).json({ error: "Table is full" });
      if (targetSeat >= table.maxSeats) return res.status(400).json({ error: "Invalid seat" });

      const buyIn = roundMoney(data.buyIn);
      const result = await storage.acquireSeatWithBuyIn(table.id, table.name, odejs, targetSeat, buyIn);
      if (!result.success) {
        if (result.existingSeat) {
          return res.status(400).json({ error: result.error, seatNumber: result.existingSeat.seatNumber, chipStack: result.existingSeat.chipStack });
        }
        return res.status(400).json({ error: result.error });
      }

      // P-04: if the game engine refuses the player, undo the seat and the buy-in.
      const manager = getPokerManager();
      manager.getOrCreateTable(table.id, table.smallBlind, table.bigBlind, table.rakePercent, table.rakeCap, table.maxSeats);
      const added = manager.addPlayer(table.id, {
        odejs,
        username: user.username || user.firstName || `Player ${targetSeat + 1}`,
        photoUrl: user.photoUrl || undefined,
        seatNumber: targetSeat,
        chipStack: buyIn,
        isSittingOut: false,
      });
      if (!added) {
        await storage.cashOutSeat(table.id, odejs, buyIn);
        await storage.refreshTablePlayerCount(table.id);
        return res.status(409).json({ error: "Seat is not available, buy-in returned" });
      }

      await storage.refreshTablePlayerCount(table.id);
      res.json({ seatNumber: targetSeat, chipStack: buyIn });
    } catch (error) {
      sendError(res, error, "Poker sit error");
    }
  });

  app.post("/api/poker/tables/:id/leave", async (req, res) => {
    try {
      const odejs = req.userId!;
      const tableId = req.params.id;
      const seat = await storage.getPlayerSeat(tableId, odejs);
      if (!seat) return res.status(400).json({ error: "Not at table" });

      const manager = getPokerManager();
      // The manager returns the chips through its cash-out callback (storage.cashOutSeat, exactly once).
      const removed = manager.removePlayerByUser(tableId, odejs);
      let returned = removed?.chipStack ?? 0;
      if (!removed) {
        if (await storage.cashOutSeat(tableId, odejs, seat.chipStack)) returned = seat.chipStack;
      }
      await storage.refreshTablePlayerCount(tableId);
      res.json({ success: true, returned });
    } catch (error) {
      sendError(res, error, "Poker leave error");
    }
  });

  app.post("/api/poker/tables/:id/rebuy", async (req, res) => {
    try {
      const odejs = req.userId!;
      const tableId = req.params.id;
      const { amount } = z.object({ amount: z.number().positive() }).parse(req.body);
      const table = await storage.getPokerTable(tableId);
      if (!table) return res.status(404).json({ error: "Table not found" });
      const seat = await storage.getPlayerSeat(tableId, odejs);
      if (!seat) return res.status(400).json({ error: "Not at table" });

      const manager = getPokerManager();
      const currentStack = manager.getPlayerStack(tableId, odejs) ?? seat.chipStack;
      if (currentStack >= table.maxBuyIn) return res.status(400).json({ error: "Stack at maximum limit" });
      const maxRebuy = roundMoney(table.maxBuyIn - currentStack);
      if (amount < Math.min(table.minBuyIn, maxRebuy)) return res.status(400).json({ error: "Minimum rebuy amount not met" });
      if (amount > maxRebuy) return res.status(400).json({ error: `Maximum rebuy is $${maxRebuy.toFixed(2)}` });

      await storage.rebuySeat(tableId, table.name, odejs, roundMoney(amount));
      const newStack = manager.rebuy(tableId, seat.seatNumber, roundMoney(amount)) ?? roundMoney(currentStack + amount);
      await storage.updateSeatChipStack(tableId, seat.seatNumber, newStack);
      res.json({ success: true, newStack });
    } catch (error) {
      sendError(res, error, "Poker rebuy error");
    }
  });

  // Admin poker controls (A-03: through checkAdmin like every /api/admin route)
  app.post("/api/admin/poker/tables/:id/kick", async (req, res) => {
    try {
      const { seatNumber } = z.object({ seatNumber: z.number().int().min(0) }).parse(req.body);
      const result = getPokerManager().kickPlayer(req.params.id, seatNumber);
      if (!result) return res.status(404).json({ error: "Player not found" });
      await storage.refreshTablePlayerCount(req.params.id);
      res.json({ success: true, kicked: result });
    } catch (error) {
      sendError(res, error, "Admin kick error");
    }
  });

  app.post("/api/admin/poker/tables/:id/close", async (req, res) => {
    try {
      const result = getPokerManager().closeTable(req.params.id);
      // Seats that only exist in the DB (e.g. after a restart) are refunded at their stored stack.
      for (const seat of await storage.getTableSeats(req.params.id)) {
        await storage.cashOutSeat(req.params.id, seat.odejs, seat.chipStack);
      }
      await storage.refreshTablePlayerCount(req.params.id);
      res.json({ success: true, kicked: result.kicked });
    } catch (error) {
      sendError(res, error, "Admin close table error");
    }
  });

  app.post("/api/admin/poker/tables/:id/refresh", (req, res) => {
    try {
      res.json({ success: getPokerManager().refreshTable(req.params.id) });
    } catch (error) {
      sendError(res, error, "Admin refresh table error");
    }
  });

  app.get("/api/admin/poker/rake", async (_req, res) => {
    try {
      res.json({ totalRake: await storage.getTotalRake() });
    } catch (error) {
      sendError(res, error, "Get rake error");
    }
  });

  // ============ TOURNAMENTS ============

  app.get("/api/tournaments", async (_req, res) => {
    try {
      res.json(await storage.getActiveTournaments());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/tournaments/:id", async (req, res) => {
    try {
      const tournament = await storage.getTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });
      res.json({ tournament, entries: await storage.getTournamentEntries(req.params.id) });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/tournaments/:id/join", async (req, res) => {
    try {
      const tournament = await storage.getTournament(req.params.id);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });
      if (tournament.status !== "upcoming" && tournament.status !== "active") return res.status(400).json({ error: "Tournament is not active" });
      const entry = await storage.joinTournament(tournament, req.userId!);
      res.json({ success: true, entry });
    } catch (error) {
      sendError(res, error, "Join tournament error");
    }
  });

  app.get("/api/tournaments/:id/status/:userId", requireSelf("userId"), async (req, res) => {
    try {
      const entry = await storage.getTournamentEntry(req.params.id, req.params.userId);
      res.json({ joined: !!entry, entry });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/tournaments", async (req, res) => {
    try {
      const data = z.object({
        name: z.string().trim().min(1).max(100),
        nameRu: z.string().trim().min(1).max(100),
        description: z.string().max(1000).nullable().optional(),
        descriptionRu: z.string().max(1000).nullable().optional(),
        gameType: z.string().max(32).nullable().optional(),
        entryFee: z.number().min(0).optional().default(0),
        prizePool: z.number().min(0),
        minPlayers: z.number().int().min(1).optional().default(2),
        maxPlayers: z.number().int().min(1).optional().default(100),
        startAt: z.coerce.date(),
        endAt: z.coerce.date(),
      }).parse(req.body);
      if (data.endAt <= data.startAt) return res.status(400).json({ error: "endAt must be after startAt" });
      res.json(await storage.createTournament({
        ...data,
        description: data.description ?? null,
        descriptionRu: data.descriptionRu ?? null,
        gameType: data.gameType ?? null,
        status: "upcoming",
        createdBy: adminId(req),
      }));
    } catch (error) {
      sendError(res, error, "Create tournament error");
    }
  });

  app.get("/api/admin/tournaments", async (_req, res) => {
    try {
      res.json(await storage.getTournaments());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/tournaments/:id/status", async (req, res) => {
    try {
      const { status } = z.object({ status: z.enum(["upcoming", "active", "finished", "cancelled"]) }).parse(req.body);
      const updated = await storage.updateTournamentStatus(req.params.id, status);
      if (!updated) return res.status(404).json({ error: "Tournament not found" });
      res.json(updated);
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ RAFFLES ============

  app.get("/api/raffles/active", async (_req, res) => {
    try {
      res.json((await storage.getActiveRaffle()) || null);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/raffles/:id", async (req, res) => {
    try {
      const raffle = await storage.getRaffle(req.params.id);
      if (!raffle) return res.status(404).json({ error: "Raffle not found" });
      res.json(raffle);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/raffles/:id/winners", async (req, res) => {
    try {
      res.json(await storage.getRaffleWinners(req.params.id));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/raffles/:id/entries", async (req, res) => {
    try {
      const entries = await storage.getRaffleEntries(req.params.id);
      // Public list without internal user ids
      res.json(entries.map((e) => ({ id: e.id, username: e.username, firstName: e.firstName, vipTier: e.vipTier, joinedAt: e.joinedAt })));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/raffles/:id/join", async (req, res) => {
    try {
      const raffle = await storage.getRaffle(req.params.id);
      if (!raffle) return res.status(404).json({ error: "Raffle not found" });
      if (raffle.status !== "active") return res.status(400).json({ error: "Raffle is not active" });
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });

      if (raffle.requiredVipTier) {
        const order = ["", "none", "gold", "diamond", "godOfWin"];
        if (order.indexOf(user.vipTier || "") < order.indexOf(raffle.requiredVipTier)) {
          return res.status(403).json({ error: "VIP tier requirement not met" });
        }
      }
      if (raffle.minDeposit && raffle.minDeposit > 0 && (user.totalDeposited || 0) < raffle.minDeposit) {
        return res.status(403).json({ error: "Minimum deposit requirement not met" });
      }

      // Display data comes from the DB, not from the request body.
      const entry = await storage.joinRaffle({
        raffleId: raffle.id,
        odejs: user.id,
        username: user.username,
        firstName: user.firstName,
        vipTier: user.vipTier,
      });
      res.json({ success: true, entry });
    } catch (error) {
      sendError(res, error, "Join raffle error");
    }
  });

  app.get("/api/raffles/:id/status/:userId", requireSelf("userId"), async (req, res) => {
    try {
      const entry = await storage.getRaffleEntry(req.params.id, req.params.userId);
      res.json({ joined: !!entry, entry });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/admin/raffles", async (_req, res) => {
    try {
      res.json(await storage.getRaffles());
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/raffles", async (req, res) => {
    try {
      const data = z.object({
        name: z.string().trim().min(1).max(100),
        nameRu: z.string().trim().min(1).max(100),
        description: z.string().max(1000).nullable().optional(),
        descriptionRu: z.string().max(1000).nullable().optional(),
        prizeDescription: z.string().max(1000).nullable().optional(),
        prizeDescriptionRu: z.string().max(1000).nullable().optional(),
        maxWinners: z.number().int().min(1).max(100).optional().default(1),
        minDeposit: z.number().min(0).optional().default(0),
        requiredVipTier: z.enum(["gold", "diamond", "godOfWin"]).nullable().optional(),
      }).parse(req.body);
      res.json(await storage.createRaffle({
        name: data.name,
        nameRu: data.nameRu,
        description: data.description ?? null,
        descriptionRu: data.descriptionRu ?? null,
        prizeDescription: data.prizeDescription ?? null,
        prizeDescriptionRu: data.prizeDescriptionRu ?? null,
        maxWinners: data.maxWinners,
        minDeposit: data.minDeposit,
        requiredVipTier: data.requiredVipTier ?? null,
        status: "draft",
        createdBy: adminId(req),
      }));
    } catch (error) {
      sendError(res, error, "Create raffle error");
    }
  });

  app.post("/api/admin/raffles/:id/activate", async (req, res) => {
    try {
      const updated = await storage.activateRaffle(req.params.id);
      if (!updated) return res.status(404).json({ error: "Raffle not found" });
      res.json(updated);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/raffles/:id/status", async (req, res) => {
    try {
      const { status } = z.object({ status: z.enum(["draft", "active", "spinning", "completed", "cancelled"]) }).parse(req.body);
      const updated = await storage.updateRaffleStatus(req.params.id, status);
      if (!updated) return res.status(404).json({ error: "Raffle not found" });
      res.json(updated);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/raffles/:id/draw", async (req, res) => {
    try {
      const ended = await storage.endRaffle(req.params.id, adminId(req));
      if (!ended) return res.status(409).json({ error: "Raffle is not active" });
      res.json({ success: true, winners: await storage.drawRaffleWinners(req.params.id, adminId(req)) });
    } catch (error) {
      sendError(res, error, "Draw raffle error");
    }
  });

  // ============ SPIN & GO (P-07: disabled until the tournament flow is finished) ============

  app.get("/api/spingo/queues", async (_req, res) => {
    try {
      if (!SPIN_GO_ENABLED) return res.json([]);
      const { getSpinGoManager } = await import("./poker/spinGoManager");
      res.json(getSpinGoManager()?.getAllQueues() ?? []);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/spingo/register", async (req, res) => {
    try {
      if (!SPIN_GO_ENABLED) return res.status(503).json({ error: "Spin&Go is temporarily unavailable" });
      const { configId } = z.object({ configId: z.string() }).parse(req.body);
      const config = spinGoConfigs.find((c) => c.id === configId);
      if (!config) return res.status(400).json({ error: "Invalid Spin&Go configuration" });
      const user = await storage.getUser(req.userId!);
      if (!user) return res.status(404).json({ error: "User not found" });

      const { getSpinGoManager } = await import("./poker/spinGoManager");
      const manager = getSpinGoManager();
      if (!manager) return res.status(503).json({ error: "Spin&Go manager not initialized" });

      await storage.updateBalance(user.id, -config.buyIn, "spingo_buyin", `Spin&Go $${config.buyIn} buy-in`);
      const result = manager.registerPlayer(configId, user.id, user.username || user.firstName || "Player", user.photoUrl || undefined);
      if (!result.success) {
        await storage.updateBalance(user.id, config.buyIn, "spingo_refund", `Spin&Go $${config.buyIn} refund`);
        return res.status(400).json({ error: result.error });
      }
      res.json({ success: true, queuePosition: result.queuePosition, buyIn: config.buyIn });
    } catch (error) {
      sendError(res, error, "Spin&Go register error");
    }
  });

  app.post("/api/spingo/unregister", async (req, res) => {
    try {
      const { configId } = z.object({ configId: z.string() }).parse(req.body);
      const config = spinGoConfigs.find((c) => c.id === configId);
      const { getSpinGoManager } = await import("./poker/spinGoManager");
      const manager = getSpinGoManager();
      if (!manager || !config) return res.json({ success: false });
      const success = manager.unregisterPlayer(configId, req.userId!);
      if (success) await storage.updateBalance(req.userId!, config.buyIn, "spingo_refund", `Spin&Go $${config.buyIn} refund`);
      res.json({ success });
    } catch (error) {
      sendError(res, error, "Spin&Go unregister error");
    }
  });

  app.get("/api/spingo/status/:userId", requireSelf("userId"), async (req, res) => {
    try {
      const { getSpinGoManager } = await import("./poker/spinGoManager");
      const manager = getSpinGoManager();
      if (!manager || !SPIN_GO_ENABLED) return res.json({ inQueue: false, inMatch: false });
      const queue = manager.isPlayerInQueue(req.params.userId);
      const match = manager.getPlayerMatch(req.params.userId);
      res.json({
        inQueue: queue.inQueue,
        queueConfigId: queue.configId,
        queuePosition: queue.position,
        inMatch: !!match,
        match: match ? {
          matchId: match.matchId, multiplier: match.multiplier, prizePool: match.prizePool, status: match.status,
          tableId: match.tableId, players: match.players.map((p) => ({ username: p.username, photoUrl: p.photoUrl })),
        } : null,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/spingo/match/:matchId", async (req, res) => {
    try {
      const { getSpinGoManager } = await import("./poker/spinGoManager");
      const match = getSpinGoManager()?.getMatch(req.params.matchId);
      if (!match || !match.players.some((p) => p.odejs === req.userId)) return res.status(404).json({ error: "Match not found" });
      res.json(match);
    } catch (error) {
      sendError(res, error);
    }
  });

  // ============ SERVER ============

  const httpServer = createServer(app);
  gameSocket.setup(httpServer);
  return httpServer;
}
