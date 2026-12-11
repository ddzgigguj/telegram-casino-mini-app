import type { Express } from "express";
import { eq } from "drizzle-orm";
import { giftCollections } from "@shared/schema";
import { db } from "./db";
import { getBot } from "./telegramBot";

/**
 * Regular (non-NFT) Telegram gifts: Heart, Bear, Rose and the rest, 15-100 Stars each.
 * They are prizes like NFT collections. On withdrawal the bot buys the gift from Telegram with its own
 * Stars balance and sends it to the player (Bot API sendGift), so no stock is needed.
 * Telegram's catalogue (getAvailableGifts) refreshes the gift ids and pictures when the bot is running.
 */

type RegularGift = { slug: string; name: string; emoji: string; stars: number; tgId: string };

const DEFAULTS: RegularGift[] = [
  { slug: "heart", name: "Heart", emoji: "💝", stars: 15, tgId: "5170145012310081615" },
  { slug: "bear", name: "Bear", emoji: "🧸", stars: 15, tgId: "5170233102089322756" },
  { slug: "giftbox", name: "Gift Box", emoji: "🎁", stars: 25, tgId: "5170250947678437525" },
  { slug: "rose", name: "Rose", emoji: "🌹", stars: 25, tgId: "5168103777563050263" },
  { slug: "cake", name: "Cake", emoji: "🎂", stars: 50, tgId: "5170144170496491616" },
  { slug: "bouquet", name: "Bouquet", emoji: "💐", stars: 50, tgId: "5170314324215857265" },
  { slug: "rocket", name: "Rocket", emoji: "🚀", stars: 50, tgId: "5170564780938756245" },
  { slug: "champagne", name: "Champagne", emoji: "🍾", stars: 50, tgId: "6028601630662853006" },
  { slug: "trophy", name: "Trophy", emoji: "🏆", stars: 100, tgId: "5168043875654172773" },
  { slug: "ring", name: "Ring", emoji: "💍", stars: 100, tgId: "5170690322832818290" },
  { slug: "diamond", name: "Diamond", emoji: "💎", stars: 100, tgId: "5170521118301225164" },
];

const idOf = (slug: string) => `regular-${slug}`;
const imageOf = (slug: string) => `/gift-img/${idOf(slug)}`;
const bySlugId = new Map(DEFAULTS.map((g) => [idOf(g.slug), g]));

/** Sticker thumbnail file ids from Telegram's catalogue, and downloaded pictures. */
const thumbIds = new Map<string, string>();
const pictures = new Map<string, { type: string; data: Buffer }>();

type TgGift = {
  id: string;
  star_count: number;
  remaining_count?: number;
  sticker?: { emoji?: string; file_id?: string; thumbnail?: { file_id: string } };
};

/** Adds the regular gifts as collections (switched off, priced at Telegram's price). */
export async function seedRegularGifts() {
  for (const g of DEFAULTS) {
    await db.insert(giftCollections).values({
      id: idOf(g.slug), name: g.name, priceStars: g.stars, imageUrl: imageOf(g.slug),
      isActive: false, priceAuto: false, kind: "regular", tgGiftId: g.tgId,
    }).onConflictDoNothing();
  }
}

/** Refreshes gift ids and pictures from Telegram's catalogue (matched by emoji and price). */
export async function syncRegularGiftCatalogue(): Promise<number> {
  const bot = getBot() as any;
  if (!bot) return 0;
  const result: { gifts?: TgGift[] } = await bot._request("getAvailableGifts", { form: {} });
  let matched = 0;
  for (const g of DEFAULTS) {
    const candidates = (result.gifts || []).filter((t) => t.remaining_count == null && t.sticker?.emoji === g.emoji);
    const tg = candidates.find((t) => t.star_count === g.stars) ?? candidates[0];
    if (!tg) continue;
    matched++;
    const thumb = tg.sticker?.thumbnail?.file_id;
    if (thumb && thumbIds.get(idOf(g.slug)) !== thumb) { thumbIds.set(idOf(g.slug), thumb); pictures.delete(idOf(g.slug)); }
    await db.update(giftCollections).set({ tgGiftId: tg.id, updatedAt: new Date() }).where(eq(giftCollections.id, idOf(g.slug)));
  }
  return matched;
}

/** Sends a regular gift to a player; the bot pays Telegram's price from its Stars balance. */
export async function sendRegularGift(telegramId: string, tgGiftId: string) {
  const bot = getBot() as any;
  if (!bot) throw new Error("Telegram bot is not running");
  await bot._request("sendGift", { form: { user_id: Number(telegramId), gift_id: tgGiftId } });
}

export const regularGiftsAvailable = () => !!getBot();

function emojiSvg(emoji: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text x="50" y="54" font-size="72" text-anchor="middle" dominant-baseline="middle">${emoji}</text></svg>`;
}

async function loadPicture(id: string): Promise<{ type: string; data: Buffer } | null> {
  const cached = pictures.get(id);
  if (cached) return cached;
  const fileId = thumbIds.get(id);
  const bot = getBot() as any;
  if (!fileId || !bot) return null;
  try {
    const url: string = await bot.getFileLink(fileId);
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const type = /\.jpe?g$/i.test(url) ? "image/jpeg" : /\.png$/i.test(url) ? "image/png" : "image/webp";
    const pic = { type, data: Buffer.from(await res.arrayBuffer()) };
    pictures.set(id, pic);
    return pic;
  } catch {
    return null;
  }
}

/** Public picture route (outside /api so <img> tags work): Telegram's sticker picture, or the emoji. */
export function registerRegularGiftImages(app: Express) {
  app.get("/gift-img/:id", async (req, res) => {
    const gift = bySlugId.get(req.params.id);
    if (!gift) return res.status(404).end();
    const pic = await loadPicture(req.params.id);
    res.setHeader("Cache-Control", "public, max-age=86400");
    if (pic) return res.type(pic.type).send(pic.data);
    res.type("image/svg+xml").send(emojiSvg(gift.emoji));
  });
}

let started = false;
export function startRegularGifts() {
  if (started) return;
  started = true;
  const run = async () => {
    try {
      await seedRegularGifts();
      const n = await syncRegularGiftCatalogue();
      if (n) console.log(`[regular-gifts] ${n} gifts matched in Telegram's catalogue`);
    } catch (error: any) {
      console.warn("[regular-gifts] catalogue sync failed:", error?.message || error);
    }
  };
  void run();
  setInterval(run, 6 * 60 * 60 * 1000).unref();
}
