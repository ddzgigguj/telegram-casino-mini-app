import TelegramBot from "node-telegram-bot-api";
import fs from "fs";
import { randomUUID } from "node:crypto";

// T-01: one variable name everywhere (same as auth.ts and .env.example)
const token = process.env.TELEGRAM_BOT_TOKEN;

/** T-05: the Mini App URL must be configured explicitly; there is no foreign fallback domain. */
function getAppUrl(): string | null {
  const url = process.env.MINI_APP_URL || process.env.REPLIT_DEPLOYMENT_URL;
  if (!url) return null;
  return url.startsWith("http") ? url : `https://${url}`;
}

export const SUPPORT_USERNAME = "grandStake_help";

function welcomeKeyboard(ru: boolean, startParam?: string): TelegramBot.InlineKeyboardMarkup {
  const play = playKeyboard(ru ? "🎮 ИГРАТЬ" : "🎮 PLAY NOW", startParam);
  const support = [{ text: ru ? "💬 Поддержка" : "💬 Support", url: `https://t.me/${SUPPORT_USERNAME}` }];
  return { inline_keyboard: [...(play?.inline_keyboard ?? []), support] };
}

function welcomeText(ru: boolean, firstName: string, invited: boolean): string {
  const name = firstName ? `, ${escapeHtml(firstName.slice(0, 64))}` : "";
  if (ru) {
    return (
      `👑 <b>GRAND STAKE</b> — казино прямо в Telegram\n\n` +
      `Привет${name}! 👋\n\n` +
      `🎁 <b>50 ★ в подарок</b> — начислим при первом входе.` +
      (invited ? `\n🤝 <b>Вас пригласил друг!</b>` : "") +
      `\n\n🎮 <b>Игры:</b> Poker, Blackjack, Crash, Avia Masters, Mines, Dice, Шахта, слоты The Luxe и Egypt Treasures, Turtle Race, Камень-ножницы-бумага\n` +
      `📦 <b>Кейсы и апгрейд</b> — выигрывайте NFT и подарки Telegram\n` +
      `⚡️ Пополнение звёздами, вывод подарков прямо в Telegram\n` +
      `🔒 Честный проверяемый генератор случайных чисел\n\n` +
      `💬 Поддержка: @${SUPPORT_USERNAME}\n` +
      `🔞 18+. Играйте ответственно.`
    );
  }
  return (
    `👑 <b>GRAND STAKE</b> — a casino right inside Telegram\n\n` +
    `Hi${name}! 👋\n\n` +
    `🎁 <b>50 ★ free</b> — credited on your first login.` +
    (invited ? `\n🤝 <b>You were invited by a friend!</b>` : "") +
    `\n\n🎮 <b>Games:</b> Poker, Blackjack, Crash, Avia Masters, Mines, Dice, Minedrop, The Luxe and Egypt Treasures slots, Turtle Race, Rock-Paper-Scissors\n` +
    `📦 <b>Cases and upgrades</b> — win NFTs and Telegram gifts\n` +
    `⚡️ Deposit with Stars, withdraw gifts straight to Telegram\n` +
    `🔒 Provably fair random numbers\n\n` +
    `💬 Support: @${SUPPORT_USERNAME}\n` +
    `🔞 18+. Play responsibly.`
  );
}

function playKeyboard(text: string, startParam?: string): TelegramBot.InlineKeyboardMarkup | undefined {
  const url = getAppUrl();
  if (!url) return undefined;
  const target = startParam ? `${url}${url.includes("?") ? "&" : "?"}ref=${encodeURIComponent(startParam)}` : url;
  return { inline_keyboard: [[{ text, web_app: { url: target } }]] };
}

/** T-04: HTML parse mode with escaping, so user-provided text can never break formatting. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

let bot: TelegramBot | null = null;
let botStartTime = 0;
const processedChats = new Map<number, number>();

export function stopTelegramBot() {
  if (bot) {
    bot.stopPolling();
    bot = null;
    processedChats.clear();
    console.log("Telegram bot stopped");
  }
}

export function initTelegramBot() {
  if (!token) {
    console.log("TELEGRAM_BOT_TOKEN not set, bot disabled");
    return null;
  }
  if (!getAppUrl()) {
    console.warn("MINI_APP_URL is not set: the bot will not show the Play button");
  }

  stopTelegramBot();
  botStartTime = Math.floor(Date.now() / 1000);

  try {
    bot = new TelegramBot(token, {
      polling: {
        interval: 3000,
        autoStart: true,
        params: {
          timeout: 30,
          // business_connection is needed for NFT gift deposits (Telegram Business account)
          allowed_updates: JSON.stringify(["message", "callback_query", "pre_checkout_query", "business_connection"]),
        } as any,
      },
    });

    bot.on("polling_error", (error: any) => {
      if (error?.code === "ETELEGRAM" && String(error.message).includes("409 Conflict")) {
        console.log("Polling conflict detected (another instance active) - bot still works for sending");
      } else {
        console.error("Bot polling error:", error?.message);
      }
    });

    bot.getMe()
      .then((me) => console.log(`Telegram bot started: @${me.username} (ID: ${me.id})`))
      .catch((err) => console.error("Failed to get bot info:", err.message));

    bot.onText(/^\/start(?:\s+(.+))?$/, async (msg, match) => {
      if (msg.date < botStartTime) return;
      const chatId = msg.chat.id;
      const now = Date.now();
      if (now - (processedChats.get(chatId) || 0) < 5000) return;
      processedChats.set(chatId, now);
      if (processedChats.size > 10000) {
        const cutoff = now - 60000;
        processedChats.forEach((time, cid) => { if (time < cutoff) processedChats.delete(cid); });
      }

      const rawParam = match?.[1]?.trim() || "";
      const startParam = /^[A-Za-z0-9_-]{1,64}$/.test(rawParam) ? rawParam.replace(/^ref_/, "") : undefined;

      // T-06: the list matches the games that are actually in the app
      const ru = /^(ru|uk|be|kk|uz|ky|tg|hy|az)/i.test(msg.from?.language_code || "ru");
      const text = welcomeText(ru, msg.from?.first_name || "", !!startParam);

      try {
        await bot!.sendMessage(chatId, text, { parse_mode: "HTML", reply_markup: welcomeKeyboard(ru, startParam) });
      } catch (err) {
        console.error("Failed to send start message:", err);
      }
    });

    bot.onText(/^\/balance$/, async (msg) => {
      if (msg.date < botStartTime) return;
      await bot!.sendMessage(msg.chat.id, "💰 Your balance is shown in the app.", { reply_markup: playKeyboard("🎮 Open") });
    });

    console.log("Telegram bot initialized successfully");
    return bot;
  } catch (error) {
    console.error("Failed to initialize Telegram bot:", error);
    return null;
  }
}

export function getBot() {
  return bot;
}

async function sendOne(chatId: string, message: string, photoPath?: string) {
  const options = { parse_mode: "HTML" as const, reply_markup: playKeyboard("ИГРАТЬ") };
  const html = escapeHtml(message);
  if (photoPath && fs.existsSync(photoPath)) {
    await bot!.sendPhoto(chatId, fs.createReadStream(photoPath), { caption: html, ...options });
  } else {
    await bot!.sendMessage(chatId, html, options);
  }
}

export async function sendPromotionalMessage(chatIds: string[], message: string, photoPath?: string) {
  if (!bot) throw new Error("Bot not initialized");
  const results: { chatId: string; success: boolean; error?: string }[] = [];
  for (const chatId of chatIds) {
    try {
      await sendOne(chatId, message, photoPath);
      results.push({ chatId, success: true });
    } catch (error: any) {
      results.push({ chatId, success: false, error: error?.message });
    }
  }
  return results;
}

// T-03: broadcasts run in the background under Telegram's limit (~25 messages/s), honouring 429 retry_after.
interface BroadcastJob { id: string; total: number; sent: number; failed: number; done: boolean }
const broadcastJobs = new Map<string, BroadcastJob>();

export function queueBroadcast(chatIds: string[], message: string, photoPath?: string): BroadcastJob {
  if (!bot) throw new Error("Bot not initialized");
  const job: BroadcastJob = { id: randomUUID(), total: chatIds.length, sent: 0, failed: 0, done: false };
  broadcastJobs.set(job.id, job);

  const delayMs = 1000 / 25;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    for (const chatId of chatIds) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await sendOne(chatId, message, photoPath);
          job.sent++;
          break;
        } catch (error: any) {
          const retryAfter = Number(error?.response?.body?.parameters?.retry_after);
          if (retryAfter > 0 && attempt < 2) {
            await sleep(retryAfter * 1000);
            continue;
          }
          job.failed++;
          break;
        }
      }
      await sleep(delayMs);
    }
    job.done = true;
    console.log(`Broadcast ${job.id} finished: sent=${job.sent} failed=${job.failed}`);
    setTimeout(() => broadcastJobs.delete(job.id), 60 * 60 * 1000).unref();
  })().catch((error) => {
    job.done = true;
    console.error("Broadcast failed:", error);
  });
  return job;
}

export function getBroadcastJob(id: string) {
  return broadcastJobs.get(id);
}

export async function createStarsInvoiceLink(amount: number, userId: string): Promise<string> {
  if (!bot) throw new Error("Bot not initialized");
  return bot.createInvoiceLink(
    `${amount} Stars`,
    "Пополнение баланса Stars",
    JSON.stringify({ userId, amount, type: "stars_deposit" }),
    "",
    "XTR",
    [{ label: `${amount} Stars`, amount }],
  );
}

function parsePayload(raw: string): { userId: string; amount: number; type: string } | null {
  try {
    const data = JSON.parse(raw);
    if (typeof data?.userId !== "string" || !Number.isInteger(data?.amount) || data.amount <= 0 || data.type !== "stars_deposit") return null;
    return data;
  } catch {
    return null;
  }
}

/**
 * T-02: payments are credited once per charge id, enforced by a unique DB constraint (survives restarts).
 * The handler returns false for an already-processed charge.
 */
export function initStarsPaymentHandlers(onPaymentSuccess: (userId: string, amount: number, chargeId: string) => Promise<boolean>) {
  if (!bot) return;

  bot.on("pre_checkout_query", async (query) => {
    const payload = parsePayload(query.invoice_payload);
    const valid = !!payload && query.currency === "XTR" && query.total_amount === payload.amount;
    try {
      await bot!.answerPreCheckoutQuery(query.id, valid, valid ? {} : { error_message: "Invalid payment, please create a new invoice." });
    } catch (error) {
      console.error("Pre-checkout query failed:", error);
    }
  });

  bot.on("successful_payment", async (msg) => {
    const payment = msg.successful_payment;
    if (!payment) return;
    const payload = parsePayload(payment.invoice_payload);
    if (!payload || payment.currency !== "XTR") {
      console.error("Unexpected payment payload", payment.telegram_payment_charge_id);
      return;
    }
    try {
      // Credit what was actually paid, not what the payload claims.
      const credited = await onPaymentSuccess(payload.userId, payment.total_amount, payment.telegram_payment_charge_id);
      if (credited) {
        await bot!.sendMessage(msg.chat.id, `✅ <b>Оплата успешна!</b>\n\n⭐ ${payment.total_amount} Stars зачислено на ваш баланс!`, { parse_mode: "HTML" });
      }
    } catch (error) {
      console.error("Successful payment handling failed:", error);
    }
  });
}
