import { createHash } from "node:crypto";
import type { Express } from "express";
import { z } from "zod";
import { and, asc, eq, inArray, isNull, isNotNull, sql, desc } from "drizzle-orm";
import {
  giftCollections, userGifts, cases, caseItems, caseCategories, users, bets, settings,
  roundMoney, upgradeChance, upgradeConfigFrom, giftImageUrl, UPGRADE_MIN_CHANCE,
  type GiftCollection, type UserGift, type User,
} from "@shared/schema";
import { db } from "./db";
import { storage, ConflictError, NotFoundError, InsufficientFundsError } from "./storage";
import { secureRandom } from "./rng";
import { sendError, afterSettlement } from "./gameSettlement";
import { getBot } from "./telegramBot";
import { syncGiftMarket, repriceFromStoredFloors } from "./giftMarket";
import { sendRegularGift, regularGiftsAvailable } from "./regularGifts";

// ============================================================================
// Telegram Business account: receives NFT gifts from players and sends won ones out.
// Bot API methods used: getBusinessAccountGifts, transferGift (Bot API 9.0+).
// ============================================================================

type TgUniqueGift = {
  base_name: string;
  name: string;
  number: number;
  model?: { name?: string };
  symbol?: { name?: string };
  backdrop?: { name?: string };
};
type TgOwnedGift = {
  type: "regular" | "unique";
  gift: TgUniqueGift;
  owned_gift_id?: string;
  sender_user?: { id: number };
  transfer_star_count?: number;
};

async function callBotApi<T>(method: string, form: Record<string, unknown>): Promise<T> {
  const bot = getBot() as any;
  if (!bot) throw new Error("Telegram bot is not running");
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(form)) if (v !== undefined) payload[k] = v;
  return bot._request(method, { form: payload }) as Promise<T>;
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/**
 * Stable collection id. Latin names keep the id Telegram gifts are matched by ("Plush Pepe" -> "plushpepe").
 * Cyrillic is transliterated and any other script is hashed, so two different names never share one id.
 */
export function collectionIdFromBaseName(baseName: string): string {
  const name = baseName.trim().toLowerCase();
  const latin = name.replace(/[а-яё]/g, (c) => TRANSLIT[c] ?? "").replace(/[^a-z0-9]/g, "").slice(0, 48);
  if (latin) return latin;
  return `gift-${createHash("sha1").update(name).digest("hex").slice(0, 12)}`;
}

async function getConnectionId(): Promise<string | null> {
  const s = await storage.getSettings();
  return (s as any).giftsBusinessConnectionId || null;
}

/** Stores the business connection when an admin connects the bot to their Telegram Business account. */
export async function handleBusinessConnection(connection: any) {
  try {
    const ownerTelegramId = String(connection?.user?.id ?? "");
    const owner = ownerTelegramId ? await storage.getUserByTelegramId(ownerTelegramId) : undefined;
    const envAdmins = (process.env.ADMIN_TELEGRAM_IDS || "").split(",").map((s) => s.trim());
    const isAdmin = owner?.isAdmin || envAdmins.includes(ownerTelegramId);
    if (!isAdmin) {
      console.warn(`[gifts] business connection from non-admin ${ownerTelegramId} ignored`);
      return;
    }
    const enabled = connection.is_enabled !== false;
    await db.update(settings).set({
      giftsBusinessConnectionId: enabled ? String(connection.id) : null,
      giftsAccountUsername: enabled ? (connection.user?.username ?? null) : null,
    } as any).where(eq(settings.id, "global"));
    console.log(`[gifts] business connection ${enabled ? "saved" : "removed"} (@${connection.user?.username ?? "?"})`);
    if (enabled) void syncBusinessGifts();
  } catch (error) {
    console.error("[gifts] business connection error:", error);
  }
}

async function ensureCollection(gift: TgUniqueGift): Promise<string> {
  const id = collectionIdFromBaseName(gift.base_name);
  await db.insert(giftCollections)
    .values({ id, name: gift.base_name, priceStars: 0, imageUrl: giftImageUrl(gift.name), isActive: false })
    .onConflictDoNothing();
  return id;
}

let syncing = false;

/**
 * Reads the NFT gifts on the business account and records new ones.
 * A gift from a registered player goes to that player's inventory; a gift from someone who has not
 * opened the app yet waits as "unclaimed"; a gift without a sender becomes house stock.
 */
export async function syncBusinessGifts(): Promise<{ added: number }> {
  if (syncing) return { added: 0 };
  syncing = true;
  let added = 0;
  try {
    const connectionId = await getConnectionId();
    if (!connectionId || !getBot()) return { added: 0 };
    let offset: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await callBotApi<{ gifts: TgOwnedGift[]; next_offset?: string }>("getBusinessAccountGifts", {
        business_connection_id: connectionId,
        limit: 100,
        offset,
      });
      for (const owned of result.gifts || []) {
        if (owned.type !== "unique" || !owned.owned_gift_id) continue;
        const exists = await db.select({ id: userGifts.id }).from(userGifts).where(eq(userGifts.ownedGiftId, owned.owned_gift_id));
        if (exists.length > 0) continue;

        const collectionId = await ensureCollection(owned.gift);
        const senderId = owned.sender_user?.id ? String(owned.sender_user.id) : null;
        const sender = senderId ? await storage.getUserByTelegramId(senderId) : undefined;
        const inserted = await db.insert(userGifts).values({
          odejs: sender?.id ?? null,
          collectionId,
          giftName: owned.gift.name,
          number: owned.gift.number,
          model: owned.gift.model?.name ?? null,
          backdrop: owned.gift.backdrop?.name ?? null,
          symbol: owned.gift.symbol?.name ?? null,
          ownedGiftId: owned.owned_gift_id,
          transferStarCount: owned.transfer_star_count ?? null,
          senderTelegramId: senderId,
          source: "deposit",
          status: senderId && !sender ? "unclaimed" : "available",
        }).onConflictDoNothing().returning();
        if (inserted.length > 0) {
          added++;
          if (sender) void notifyDeposit(sender, owned.gift);
        }
      }
      if (!result.next_offset) break;
      offset = result.next_offset;
    }
  } catch (error: any) {
    console.error("[gifts] sync error:", error?.message || error);
  } finally {
    syncing = false;
  }
  return { added };
}

async function notifyDeposit(user: User, gift: TgUniqueGift) {
  try {
    await getBot()?.sendMessage(user.telegramId, `🎁 ${gift.base_name} #${gift.number} added to your inventory.`);
  } catch {
    /* the player may have blocked the bot */
  }
}

/** Gives a player the gifts they sent before their first login. */
export async function claimUnclaimedGifts(user: User) {
  await db.update(userGifts)
    .set({ odejs: user.id, status: "available", updatedAt: new Date() })
    .where(and(eq(userGifts.status, "unclaimed"), eq(userGifts.senderTelegramId, user.telegramId)));
}

let syncTimer: NodeJS.Timeout | null = null;
export function startGiftSync() {
  if (syncTimer) return;
  syncTimer = setInterval(() => { void syncBusinessGifts(); }, 30_000);
  syncTimer.unref();
  void syncBusinessGifts();
}

// ============================================================================
// Inventory helpers
// ============================================================================

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

async function collectionsById(ids: string[], executor: Executor = db): Promise<Map<string, GiftCollection>> {
  if (ids.length === 0) return new Map();
  const rows = await executor.select().from(giftCollections).where(inArray(giftCollections.id, Array.from(new Set(ids))));
  return new Map(rows.map((c) => [c.id, c]));
}

function itemView(item: UserGift, collection?: GiftCollection) {
  return {
    id: item.id,
    collectionId: item.collectionId,
    name: collection?.name ?? item.collectionId,
    giftName: item.giftName,
    number: item.number,
    model: item.model,
    backdrop: item.backdrop,
    imageUrl: item.giftName ? giftImageUrl(item.giftName) : collection?.imageUrl ?? null,
    value: collection && collection.isActive ? collection.priceStars : 0,
    priced: !!collection && collection.isActive && collection.priceStars > 0,
    isNft: !!item.ownedGiftId, // backed by a specific NFT on the account
    kind: collection?.kind ?? "nft",
    status: item.status,
    source: item.source,
    createdAt: item.createdAt,
  };
}

function collectionView(c: GiftCollection) {
  return { id: c.id, name: c.name, value: c.priceStars, imageUrl: c.imageUrl, kind: c.kind };
}

/** A gift that leaves a player's inventory: a real NFT goes back to house stock, a won item is consumed. */
async function releaseItem(item: UserGift, status: "used" | "sold", executor: Executor) {
  if (item.ownedGiftId) {
    await executor.update(userGifts).set({ odejs: null, status: "available", updatedAt: new Date() }).where(eq(userGifts.id, item.id));
  } else {
    await executor.update(userGifts).set({ status, updatedAt: new Date() }).where(eq(userGifts.id, item.id));
  }
}

async function lockPlayerItems(userId: string, ids: string[], executor: Executor): Promise<UserGift[]> {
  if (ids.length === 0) return [];
  const rows = await executor.select().from(userGifts)
    .where(and(inArray(userGifts.id, ids), eq(userGifts.odejs, userId), eq(userGifts.status, "available")))
    .for("update");
  if (rows.length !== new Set(ids).size) throw new ConflictError("Some of the selected gifts are no longer available");
  return rows;
}

async function recordBet(executor: Executor, userId: string, gameType: string, amount: number, payout: number, gameData: unknown) {
  await executor.insert(bets).values({
    odejs: userId,
    gameType,
    currency: "stars",
    amount,
    multiplier: amount > 0 ? payout / amount : 0,
    payout,
    isWin: payout > 0,
    gameData: JSON.stringify(gameData),
  });
}

function weightedPick<T extends { weight: number }>(items: T[]): T {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let roll = secureRandom() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll < 0) return item;
  }
  return items[items.length - 1];
}

async function withdrawRegular(req: any, res: any, uid: string, col: GiftCollection) {
  if (!regularGiftsAvailable() || !col.tgGiftId) return res.status(503).json({ error: "Gift withdrawals are not available right now" });
  const user = await storage.getUser(uid);
  if (!user) return res.status(404).json({ error: "User not found" });
  const item = await db.transaction(async (tx) => {
    const [locked] = await lockPlayerItems(uid, [req.params.id], tx);
    await tx.update(userGifts).set({ status: "withdrawing", updatedAt: new Date() }).where(eq(userGifts.id, locked.id));
    return locked;
  });
  try {
    await sendRegularGift(user.telegramId, col.tgGiftId);
    await db.update(userGifts).set({ status: "withdrawn", updatedAt: new Date() }).where(eq(userGifts.id, item.id));
    return res.json({ success: true });
  } catch (error: any) {
    await db.update(userGifts).set({ status: "available", updatedAt: new Date() }).where(eq(userGifts.id, item.id))
      .catch((e) => console.error("[gifts] rollback failed:", e));
    console.error("[gifts] sendGift failed:", error?.message || error);
    return res.status(502).json({
      error: "Telegram could not send the gift. Try again later.",
      errorRu: "Telegram не отправил подарок. Попробуйте позже или продайте его за звёзды.",
    });
  }
}

// ============================================================================
// Routes
// ============================================================================

export function registerGiftRoutes(app: Express) {
  const userId = (req: any): string => req.userId!;

  // ---------- Deposit info and inventory ----------

  app.get("/api/gifts/info", async (_req, res) => {
    try {
      const s = await storage.getSettings();
      res.json({
        accountUsername: (s as any).giftsAccountUsername || null,
        enabled: !!(s as any).giftsBusinessConnectionId,
        regularEnabled: regularGiftsAvailable(),
        upgrade: upgradeConfigFrom(s as any),
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/gifts/collections", async (_req, res) => {
    try {
      const rows = await db.select().from(giftCollections)
        .where(and(eq(giftCollections.isActive, true), sql`${giftCollections.priceStars} > 0`))
        .orderBy(asc(giftCollections.priceStars));
      res.json(rows.map(collectionView));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.get("/api/gifts/inventory", async (req, res) => {
    try {
      const items = await db.select().from(userGifts)
        .where(and(eq(userGifts.odejs, userId(req)), inArray(userGifts.status, ["available", "withdrawing"])))
        .orderBy(desc(userGifts.createdAt));
      const cols = await collectionsById(items.map((i) => i.collectionId));
      res.json(items.map((i) => itemView(i, cols.get(i.collectionId))));
    } catch (error) {
      sendError(res, error);
    }
  });

  /** Lets a player check for a gift they just sent without waiting for the 30 s sync. */
  app.post("/api/gifts/refresh", async (_req, res) => {
    try {
      const result = await syncBusinessGifts();
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/gifts/:id/sell", async (req, res) => {
    try {
      const result = await db.transaction(async (tx) => {
        const [item] = await lockPlayerItems(userId(req), [req.params.id], tx);
        const cols = await collectionsById([item.collectionId], tx);
        const col = cols.get(item.collectionId);
        if (!col || !col.isActive || !(col.priceStars > 0)) throw new ConflictError("This gift has no price yet");
        await releaseItem(item, "sold", tx);
        const user = await storage.adjustBalance(userId(req), col.priceStars, "stars", "gift_sell", `Sold ${col.name}${item.number ? ` #${item.number}` : ""}`, tx);
        return { user, price: col.priceStars };
      });
      res.json({ success: true, price: result.price, newBalance: result.user.starsBalance });
    } catch (error) {
      sendError(res, error, "Gift sell error");
    }
  });

  /**
   * Sends the NFT to the player in Telegram. A won item is matched to house stock of the same
   * collection; if there is none, the player can sell it or wait.
   */
  app.post("/api/gifts/:id/withdraw", async (req, res) => {
    const uid = userId(req);
    let claimed: { player: UserGift; nft: UserGift } | null = null;
    try {
      // A regular gift: the bot buys it from Telegram and sends it, no stock needed
      const [own] = await db.select().from(userGifts).where(and(eq(userGifts.id, req.params.id), eq(userGifts.odejs, uid)));
      const ownCol = own ? (await collectionsById([own.collectionId])).get(own.collectionId) : undefined;
      if (own && ownCol?.kind === "regular") return await withdrawRegular(req, res, uid, ownCol);

      const connectionId = await getConnectionId();
      if (!connectionId) return res.status(503).json({ error: "Gift withdrawals are not available right now" });
      const user = await storage.getUser(uid);
      if (!user) return res.status(404).json({ error: "User not found" });

      claimed = await db.transaction(async (tx) => {
        const [item] = await lockPlayerItems(uid, [req.params.id], tx);
        let nft = item;
        if (!item.ownedGiftId) {
          const [stock] = await tx.select().from(userGifts)
            .where(and(
              eq(userGifts.collectionId, item.collectionId),
              isNull(userGifts.odejs),
              eq(userGifts.status, "available"),
              isNotNull(userGifts.ownedGiftId),
            ))
            .limit(1)
            .for("update", { skipLocked: true });
          if (!stock) throw new ConflictError("This gift is out of stock right now. You can sell it for Stars or try later.");
          nft = stock;
          await tx.update(userGifts).set({ status: "used", updatedAt: new Date() }).where(eq(userGifts.id, item.id));
        }
        await tx.update(userGifts).set({ odejs: uid, status: "withdrawing", updatedAt: new Date() }).where(eq(userGifts.id, nft.id));
        return { player: item, nft };
      });

      await callBotApi("transferGift", {
        business_connection_id: connectionId,
        owned_gift_id: claimed.nft.ownedGiftId,
        new_owner_chat_id: Number(user.telegramId),
        star_count: claimed.nft.transferStarCount || undefined,
      });
      await db.update(userGifts).set({ status: "withdrawn", updatedAt: new Date() }).where(eq(userGifts.id, claimed.nft.id));
      res.json({ success: true });
    } catch (error: any) {
      if (claimed) {
        // Telegram refused the transfer: put everything back as it was
        const { player, nft } = claimed;
        await db.transaction(async (tx) => {
          if (player.id !== nft.id) {
            await tx.update(userGifts).set({ odejs: null, status: "available" }).where(eq(userGifts.id, nft.id));
            await tx.update(userGifts).set({ status: "available" }).where(eq(userGifts.id, player.id));
          } else {
            await tx.update(userGifts).set({ status: "available" }).where(eq(userGifts.id, player.id));
          }
        }).catch((e) => console.error("[gifts] rollback failed:", e));
        console.error("[gifts] transfer failed:", error?.message || error);
        const account = (await storage.getSettings() as any).giftsAccountUsername;
        return res.status(502).json({
          error: "Telegram could not send the gift. Message the gifts account and try again.",
          // Telegram only sends a gift to a chat that was active with the business account in the last 24 h
          errorRu: `Telegram не отправил подарок. Напишите любое сообщение аккаунту${account ? ` @${account}` : ""} и повторите вывод.`,
        });
      }
      sendError(res, error, "Gift withdraw error");
    }
  });

  // ---------- Upgrader ----------

  app.post("/api/upgrade", async (req, res) => {
    try {
      const uid = userId(req);
      const data = z.object({
        giftIds: z.array(z.string()).max(6).default([]),
        stars: z.number().min(0).max(10_000_000).default(0),
        targetCollectionId: z.string().min(1).max(64),
        rtp: z.number().optional(), // the RTP the player's screen used; must match the current one
      }).parse(req.body);
      const stars = roundMoney(data.stars);
      const config = upgradeConfigFrom(await storage.getSettings() as any);
      if (data.rtp !== undefined && Math.abs(data.rtp - config.rtp) > 1e-9) {
        return res.status(409).json({ error: "Upgrade settings changed", errorRu: "Шансы апгрейда обновились — проверьте новый шанс и нажмите ещё раз.", code: "UPGRADE_CONFIG_CHANGED" });
      }

      const outcome = await db.transaction(async (tx) => {
        const [target] = await tx.select().from(giftCollections).where(eq(giftCollections.id, data.targetCollectionId));
        if (!target || !target.isActive || !(target.priceStars > 0)) throw new NotFoundError("Target gift not found");

        const items = await lockPlayerItems(uid, data.giftIds, tx);
        const cols = await collectionsById(items.map((i) => i.collectionId), tx);
        let stakeValue = stars;
        for (const item of items) {
          const col = cols.get(item.collectionId);
          if (!col || !col.isActive || !(col.priceStars > 0)) throw new ConflictError("One of the gifts has no price yet");
          stakeValue += col.priceStars;
        }
        stakeValue = roundMoney(stakeValue);
        if (!(stakeValue >= 1)) throw new ConflictError("Add a gift or Stars to upgrade");
        if (stakeValue >= target.priceStars) throw new ConflictError("Choose a gift that is worth more than your stake");

        const chance = upgradeChance(stakeValue, target.priceStars, config);
        if (chance < UPGRADE_MIN_CHANCE) throw new ConflictError("The chance is too low: add more to your stake");

        let user: User | null = null;
        if (stars > 0) user = await storage.adjustBalance(uid, -stars, "stars", "bet", "Upgrade stake", tx);
        for (const item of items) await releaseItem(item, "used", tx);

        const roll = secureRandom();
        const win = roll < chance;
        let wonItem: UserGift | null = null;
        if (win) {
          [wonItem] = await tx.insert(userGifts).values({
            odejs: uid, collectionId: target.id, source: "upgrade", status: "available",
          }).returning();
        }
        await recordBet(tx, uid, "upgrade", stakeValue, win ? target.priceStars : 0, {
          stakeGifts: items.map((i) => i.collectionId), stakeStars: stars, target: target.id, chance, roll,
        });
        if (!user) user = (await tx.select().from(users).where(eq(users.id, uid)))[0];
        return { win, chance, roll, stakeValue, target, wonItem, user };
      });

      void afterSettlement(uid, "upgrade", "stars", outcome.stakeValue, outcome.win ? outcome.target.priceStars : 0);
      res.json({
        win: outcome.win,
        chance: outcome.chance,
        roll: outcome.roll,
        stakeValue: outcome.stakeValue,
        target: collectionView(outcome.target),
        item: outcome.wonItem ? itemView(outcome.wonItem, outcome.target) : null,
        newBalance: outcome.user?.starsBalance,
      });
    } catch (error) {
      if (error instanceof InsufficientFundsError) return res.status(400).json({ error: "Insufficient balance" });
      sendError(res, error, "Upgrade error");
    }
  });

  // ---------- Cases ----------

  async function loadCase(caseId: string) {
    const [row] = await db.select().from(cases).where(and(eq(cases.id, caseId), eq(cases.isActive, true)));
    if (!row) return null;
    const items = await db.select().from(caseItems).where(eq(caseItems.caseId, caseId));
    const cols = await collectionsById(items.filter((i) => i.collectionId).map((i) => i.collectionId!));
    // Only drops that can really be paid: Stars, or gifts of an active priced collection
    const drops = items
      .map((i) => {
        if (i.kind === "stars" && (i.starsAmount ?? 0) > 0) {
          return { id: i.id, kind: "stars" as const, value: i.starsAmount!, weight: i.weight, name: `${i.starsAmount} ★`, imageUrl: null as string | null, collectionId: null as string | null };
        }
        const col = i.collectionId ? cols.get(i.collectionId) : undefined;
        if (i.kind === "gift" && col && col.isActive && col.priceStars > 0) {
          return { id: i.id, kind: "gift" as const, value: col.priceStars, weight: i.weight, name: col.name, imageUrl: col.imageUrl, collectionId: col.id };
        }
        return null;
      })
      .filter((d): d is NonNullable<typeof d> => d !== null && d.weight > 0);
    const totalWeight = drops.reduce((s, d) => s + d.weight, 0);
    const withChance = drops
      .map((d) => ({ ...d, chance: totalWeight > 0 ? d.weight / totalWeight : 0 }))
      .sort((a, b) => b.value - a.value);
    const expectedValue = withChance.reduce((s, d) => s + d.value * d.chance, 0);
    return { row, drops: withChance, rtp: row.priceStars > 0 ? expectedValue / row.priceStars : 0 };
  }

  app.get("/api/cases", async (_req, res) => {
    try {
      const rows = await db.select().from(cases).where(eq(cases.isActive, true)).orderBy(asc(cases.sortOrder), asc(cases.priceStars));
      const cats = new Map((await db.select().from(caseCategories)).map((c) => [c.id, c]));
      const result = [];
      for (const row of rows) {
        const loaded = await loadCase(row.id);
        if (!loaded || loaded.drops.length === 0) continue;
        result.push({
          id: row.id, name: row.name, price: row.priceStars, imageUrl: row.imageUrl,
          category: row.categoryId && cats.has(row.categoryId)
            ? { id: row.categoryId, name: cats.get(row.categoryId)!.name, sortOrder: cats.get(row.categoryId)!.sortOrder }
            : null,
          topDrops: loaded.drops.slice(0, 3).map(({ weight, ...d }) => d),
        });
      }
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  // Every drop is listed with its real probability and the case's return-to-player.
  app.get("/api/cases/:id", async (req, res) => {
    try {
      const loaded = await loadCase(req.params.id);
      if (!loaded) return res.status(404).json({ error: "Case not found" });
      res.json({
        id: loaded.row.id, name: loaded.row.name, price: loaded.row.priceStars, imageUrl: loaded.row.imageUrl,
        rtp: Math.round(loaded.rtp * 1000) / 10,
        drops: loaded.drops.map(({ weight, ...d }) => d),
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  /** Opens 1-5 cases at once: one balance charge, every drop picked independently. */
  app.post("/api/cases/:id/open", async (req, res) => {
    try {
      const uid = userId(req);
      const { count } = z.object({ count: z.number().int().min(1).max(5).default(1) }).parse(req.body ?? {});
      const loaded = await loadCase(req.params.id);
      if (!loaded || loaded.drops.length === 0) return res.status(404).json({ error: "Case not found" });
      const price = loaded.row.priceStars;
      const total = roundMoney(price * count);
      const drops = Array.from({ length: count }, () => weightedPick(loaded.drops));
      const won = roundMoney(drops.reduce((s, d) => s + d.value, 0));

      const result = await db.transaction(async (tx) => {
        let user = await storage.adjustBalance(uid, -total, "stars", "bet", `Case ${loaded.row.name}${count > 1 ? ` x${count}` : ""}`, tx);
        const items: (UserGift | null)[] = [];
        for (const drop of drops) {
          if (drop.kind === "stars") {
            user = await storage.adjustBalance(uid, drop.value, "stars", "win", `Case ${loaded.row.name}: ${drop.value} Stars`, tx);
            items.push(null);
          } else {
            const [item] = await tx.insert(userGifts).values({
              odejs: uid, collectionId: drop.collectionId!, source: "case", status: "available",
            }).returning();
            items.push(item);
          }
          await recordBet(tx, uid, "case", price, drop.value, { caseId: loaded.row.id, dropId: drop.id, kind: drop.kind });
        }
        return { user, items };
      });

      void afterSettlement(uid, "case", "stars", total, won);
      const cols = await collectionsById(drops.filter((d) => d.collectionId).map((d) => d.collectionId!));
      const results = drops.map((drop, i) => {
        const { weight, ...dropView } = drop;
        const item = result.items[i];
        return { drop: dropView, item: item ? itemView(item, cols.get(drop.collectionId!)) : null };
      });
      res.json({ results, drop: results[0].drop, item: results[0].item, newBalance: result.user.starsBalance });
    } catch (error) {
      if (error instanceof InsufficientFundsError) return res.status(400).json({ error: "Insufficient balance" });
      sendError(res, error, "Case open error");
    }
  });

  // ---------- Admin ----------

  app.get("/api/admin/gifts/collections", async (_req, res) => {
    try {
      const rows = await db.select().from(giftCollections).orderBy(asc(giftCollections.name));
      const stock = await db.select({
        collectionId: userGifts.collectionId,
        house: sql<number>`count(*) filter (where ${userGifts.odejs} is null and ${userGifts.status} = 'available' and ${userGifts.ownedGiftId} is not null)`,
        players: sql<number>`count(*) filter (where ${userGifts.odejs} is not null and ${userGifts.status} = 'available')`,
      }).from(userGifts).groupBy(userGifts.collectionId);
      const byId = new Map(stock.map((s) => [s.collectionId, s]));
      res.json(rows.map((c) => ({
        ...c,
        houseStock: Number(byId.get(c.id)?.house ?? 0),
        inPlayerInventories: Number(byId.get(c.id)?.players ?? 0),
      })));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/gifts/collections", async (req, res) => {
    try {
      const data = z.object({
        id: z.string().trim().min(1).max(64).optional(),
        name: z.string().trim().min(1).max(64),
        priceStars: z.number().min(0).max(10_000_000),
        // a full URL, or a picture served by this app (regular gifts: /gift-img/...)
        imageUrl: z.string().trim().max(500).refine((v) => /^https?:\/\//i.test(v) || /^\/[\w\-./]+$/.test(v), "Invalid image URL").nullable().optional(),
        isActive: z.boolean(),
        priceAuto: z.boolean().optional(),
      }).parse(req.body);
      const values = {
        name: data.name, priceStars: roundMoney(data.priceStars), imageUrl: data.imageUrl ?? null, isActive: data.isActive,
        ...(data.priceAuto !== undefined ? { priceAuto: data.priceAuto } : {}),
      };

      if (data.id) {
        const [row] = await db.update(giftCollections).set({ ...values, updatedAt: new Date() }).where(eq(giftCollections.id, data.id)).returning();
        if (!row) throw new NotFoundError("Collection not found");
        return res.json(row);
      }

      // Adding a new one must never overwrite an existing collection
      const [created] = await db.insert(giftCollections)
        .values({ id: collectionIdFromBaseName(data.name), ...values })
        .onConflictDoNothing()
        .returning();
      if (!created) return res.status(409).json({ error: "A collection with this name already exists", errorRu: `NFT «${data.name}» уже есть в списке` });
      res.json(created);
    } catch (error) {
      sendError(res, error, "Gift collection save error");
    }
  });

  // ---------- Market prices ----------

  const marketView = (s: any) => ({
    auto: s.giftMarketAuto !== false,
    starUsd: Number(s.giftStarUsd ?? 0.015),
    markupPercent: Number(s.giftMarkupPercent ?? 0),
    syncedAt: s.giftMarketSyncedAt ?? null,
    dataDate: s.giftMarketDataDate ?? null,
  });

  app.get("/api/admin/gifts/market", async (_req, res) => {
    try {
      res.json(marketView(await storage.getSettings()));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.put("/api/admin/gifts/market", async (req, res) => {
    try {
      const data = z.object({
        auto: z.boolean(),
        starUsd: z.number().min(0.001).max(1),
        markupPercent: z.number().min(-90).max(500),
      }).parse(req.body);
      await db.update(settings).set({ giftMarketAuto: data.auto, giftStarUsd: data.starUsd, giftMarkupPercent: data.markupPercent } as any).where(eq(settings.id, "global"));
      const repriced = await repriceFromStoredFloors();
      res.json({ ...marketView(await storage.getSettings()), repriced });
    } catch (error) {
      sendError(res, error, "Market settings error");
    }
  });

  app.post("/api/admin/gifts/market/sync", async (_req, res) => {
    try {
      res.json(await syncGiftMarket());
    } catch (error) {
      res.status(502).json({ error: (error as Error).message, errorRu: "Не удалось получить цены с рынка, попробуйте позже. Старые цены сохранены." });
    }
  });

  // Switch every collection on or off at once (only priced ones can be switched on)
  app.post("/api/admin/gifts/collections/bulk-active", async (req, res) => {
    try {
      const { active } = z.object({ active: z.boolean() }).parse(req.body);
      const rows = active
        ? await db.update(giftCollections).set({ isActive: true, updatedAt: new Date() })
          .where(and(eq(giftCollections.isActive, false), sql`${giftCollections.priceStars} > 0`)).returning({ id: giftCollections.id })
        : await db.update(giftCollections).set({ isActive: false, updatedAt: new Date() })
          .where(eq(giftCollections.isActive, true)).returning({ id: giftCollections.id });
      res.json({ changed: rows.length });
    } catch (error) {
      sendError(res, error, "Bulk update error");
    }
  });

  app.get("/api/admin/gifts/status", async (_req, res) => {
    try {
      const s = await storage.getSettings();
      res.json({
        connected: !!(s as any).giftsBusinessConnectionId,
        accountUsername: (s as any).giftsAccountUsername || null,
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/gifts/sync", async (_req, res) => {
    try {
      res.json(await syncBusinessGifts());
    } catch (error) {
      sendError(res, error);
    }
  });

  // ---------- RTP settings and results ----------
  app.get("/api/admin/gifts/rtp", async (_req, res) => {
    try {
      const c = upgradeConfigFrom(await storage.getSettings() as any);
      res.json({ upgradeRtpPercent: Math.round(c.rtp * 1000) / 10, upgradeMaxChancePercent: Math.round(c.maxChance * 1000) / 10 });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.put("/api/admin/gifts/rtp", async (req, res) => {
    try {
      const data = z.object({
        upgradeRtpPercent: z.number().min(10).max(99.5),
        upgradeMaxChancePercent: z.number().min(5).max(95),
      }).parse(req.body);
      await db.update(settings).set(data as any).where(eq(settings.id, "global"));
      res.json(data);
    } catch (error) {
      sendError(res, error, "RTP save error");
    }
  });

  /** What players staked and won in cases and upgrades: the real return and the project's result. */
  app.get("/api/admin/gifts/stats", async (_req, res) => {
    try {
      const periods = { day: "1 day", week: "7 days", month: "30 days", all: null } as const;
      const out: Record<string, Record<string, { bets: number; staked: number; paid: number }>> = {};
      for (const [key, interval] of Object.entries(periods)) {
        const rows = await db.select({
          game: bets.gameType,
          count: sql<number>`count(*)::int`,
          staked: sql<number>`coalesce(sum(${bets.amount}), 0)::float`,
          paid: sql<number>`coalesce(sum(${bets.payout}), 0)::float`,
        }).from(bets)
          .where(and(inArray(bets.gameType, ["case", "upgrade"]), interval ? sql`${bets.createdAt} > now() - ${interval}::interval` : undefined))
          .groupBy(bets.gameType);
        out[key] = {};
        for (const r of rows) out[key][r.game] = { bets: r.count, staked: roundMoney(r.staked), paid: roundMoney(r.paid) };
      }
      res.json(out);
    } catch (error) {
      sendError(res, error);
    }
  });

  // ---------- Case categories ----------
  const categoryBody = z.object({ name: z.string().trim().min(1).max(60), sortOrder: z.number().int().min(-1000).max(1000).default(0) });

  app.get("/api/admin/case-categories", async (_req, res) => {
    try {
      res.json(await db.select().from(caseCategories).orderBy(asc(caseCategories.sortOrder), asc(caseCategories.createdAt)));
    } catch (error) {
      sendError(res, error);
    }
  });

  app.post("/api/admin/case-categories", async (req, res) => {
    try {
      const data = categoryBody.parse(req.body);
      const [row] = await db.insert(caseCategories).values(data).returning();
      res.json(row);
    } catch (error) {
      sendError(res, error, "Category save error");
    }
  });

  app.put("/api/admin/case-categories/:id", async (req, res) => {
    try {
      const data = categoryBody.parse(req.body);
      const [row] = await db.update(caseCategories).set(data).where(eq(caseCategories.id, req.params.id)).returning();
      if (!row) return res.status(404).json({ error: "Category not found" });
      res.json(row);
    } catch (error) {
      sendError(res, error, "Category save error");
    }
  });

  /** Deleting a category keeps its cases; they move to "no category". */
  app.delete("/api/admin/case-categories/:id", async (req, res) => {
    try {
      await db.transaction(async (tx) => {
        await tx.update(cases).set({ categoryId: null }).where(eq(cases.categoryId, req.params.id));
        await tx.delete(caseCategories).where(eq(caseCategories.id, req.params.id));
      });
      res.json({ success: true });
    } catch (error) {
      sendError(res, error, "Category delete error");
    }
  });

  app.get("/api/admin/cases", async (_req, res) => {
    try {
      const rows = await db.select().from(cases).orderBy(asc(cases.sortOrder), asc(cases.priceStars));
      const items = rows.length ? await db.select().from(caseItems).where(inArray(caseItems.caseId, rows.map((r) => r.id))) : [];
      const result = [];
      for (const row of rows) {
        const loaded = await loadCase(row.id);
        result.push({ ...row, items: items.filter((i) => i.caseId === row.id), rtp: loaded ? Math.round(loaded.rtp * 1000) / 10 : null });
      }
      res.json(result);
    } catch (error) {
      sendError(res, error);
    }
  });

  const caseBody = z.object({
    name: z.string().trim().min(1).max(64),
    priceStars: z.number().positive().max(10_000_000),
    imageUrl: z.string().trim().url().max(500).nullable().optional(),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().default(0),
    categoryId: z.string().max(64).nullable().optional(),
    items: z.array(z.object({
      kind: z.enum(["stars", "gift"]),
      starsAmount: z.number().positive().max(10_000_000).nullable().optional(),
      collectionId: z.string().max(64).nullable().optional(),
      weight: z.number().positive().max(1_000_000),
    })).min(1).max(50),
  });

  async function saveCase(id: string | null, body: unknown) {
    const data = caseBody.parse(body);
    for (const item of data.items) {
      if (item.kind === "stars" && !(item.starsAmount && item.starsAmount > 0)) throw new ConflictError("A Stars drop needs an amount");
      if (item.kind === "gift" && !item.collectionId) throw new ConflictError("A gift drop needs a collection");
    }
    return db.transaction(async (tx) => {
      const values = { name: data.name, priceStars: roundMoney(data.priceStars), imageUrl: data.imageUrl ?? null, isActive: data.isActive, sortOrder: data.sortOrder, categoryId: data.categoryId || null };
      const [row] = id
        ? await tx.update(cases).set(values).where(eq(cases.id, id)).returning()
        : await tx.insert(cases).values(values).returning();
      if (!row) throw new NotFoundError("Case not found");
      await tx.delete(caseItems).where(eq(caseItems.caseId, row.id));
      await tx.insert(caseItems).values(data.items.map((i) => ({
        caseId: row.id,
        kind: i.kind,
        starsAmount: i.kind === "stars" ? roundMoney(i.starsAmount!) : null,
        collectionId: i.kind === "gift" ? i.collectionId! : null,
        weight: i.weight,
      })));
      return row;
    });
  }

  app.post("/api/admin/cases", async (req, res) => {
    try {
      res.json(await saveCase(null, req.body));
    } catch (error) {
      sendError(res, error, "Case create error");
    }
  });

  app.put("/api/admin/cases/:id", async (req, res) => {
    try {
      res.json(await saveCase(req.params.id, req.body));
    } catch (error) {
      sendError(res, error, "Case update error");
    }
  });

  app.delete("/api/admin/cases/:id", async (req, res) => {
    try {
      // Soft delete keeps bet history readable
      await db.update(cases).set({ isActive: false }).where(eq(cases.id, req.params.id));
      res.json({ success: true });
    } catch (error) {
      sendError(res, error);
    }
  });
}
