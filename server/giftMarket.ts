/**
 * Market prices for Telegram NFT gift collections.
 *
 * - Floor prices: a free daily snapshot of Fragment floors (USD), published as static JSON:
 *   https://github.com/Atlannn/telegram-gifts-floor-price (no key, updated once a day).
 * - English names: a community list of all gift names (github.com/Nxrix/Telegram-Gifts), and for
 *   collections missing there the og:title of the official page t.me/nft/<collection>-1 ("Plush Pepe #1").
 * - Pictures: the collection thumbnail on Fragment (fragment.com/file/gifts/<collection>/thumb.webp).
 *
 * Every collection in the snapshot is created (switched off, so the admin decides what is used),
 * and collections whose price follows the market get floor USD / Star value × (1 + markup).
 */
import { eq } from "drizzle-orm";
import { giftCollections, settings, roundMoney } from "@shared/schema";
import { db } from "./db";
import { storage } from "./storage";

const FLOORS_URL = "https://atlannn.github.io/telegram-gifts-floor-price/api/v1/latest.json";
const NAMES_URL = "https://raw.githubusercontent.com/Nxrix/Telegram-Gifts/main/data/gifts_names.json";
const SYNC_EVERY_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;

export const collectionThumbUrl = (id: string) => `https://fragment.com/file/gifts/${id}/thumb.webp`;

interface FloorSnapshot { date: string; floors: Record<string, { floor_usd: number | null }> }

async function fetchWithTimeout(url: string): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (compatible; GiftPriceSync/1.0)" } });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFloors(): Promise<FloorSnapshot> {
  const res = await fetchWithTimeout(FLOORS_URL);
  if (!res.ok) throw new Error(`floor prices: HTTP ${res.status}`);
  const data = await res.json();
  if (!data || typeof data.floors !== "object") throw new Error("floor prices: unexpected format");
  return data as FloorSnapshot;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&#39;": "'", "&apos;": "'", "&quot;": '"', "&lt;": "<", "&gt;": ">" };

/** English collection name from the official Telegram page, e.g. "plushpepe" -> "Plush Pepe". */
async function fetchEnglishName(id: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(`https://t.me/nft/${id}-1`);
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<meta property="og:title" content="([^"]+)"/i);
    if (!m) return null;
    const name = m[1]
      .replace(/&#?\w+;/g, (e) => ENTITIES[e] ?? e)
      .replace(/[’‘]/g, "'")
      .replace(/\s*#\d+\s*$/, "")
      .trim();
    return name && name.length <= 64 && !/telegram/i.test(name) ? name : null;
  } catch {
    return null;
  }
}

/** Names of newer collections that the community list may not have yet (checked on t.me and fragment.com). */
const KNOWN_NAMES: Record<string, string> = {
  algorithmcup: "Algorithm Cup", chillflame: "Chill Flame", durovsglasses: "Durov's Glasses", finepen: "Fine Pen",
  hoarsehorse: "Hoarse Horse", intelligencecup: "Intelligence Cup", libertyfigure: "Liberty Figure", luckylocket: "Lucky Locket",
  miragelamp: "Mirage Lamp", moodpack: "Mood Pack", mythmask: "Myth Mask", poolfloat: "Pool Float", rarebird: "Rare Bird",
  resistancedog: "Resistance Dog", surgeboard: "Surge Board", timelessbook: "Timeless Book", vicecream: "Vice Cream",
  victorymedal: "Victory Medal",
};

/** Fragment's collection page title is plural ("Lucky Lockets – Fragment"): used only as the last resort. */
async function fetchFragmentName(id: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(`https://fragment.com/gifts/${id}`);
    if (!res.ok) return null;
    const m = (await res.text()).match(/<title>([^<]+?)\s+[–-]\s+Fragment<\/title>/i);
    if (!m) return null;
    const plural = m[1].replace(/&#?\w+;/g, (e) => ENTITIES[e] ?? e).replace(/[’‘]/g, "'").trim();
    const single = plural.replace(/(\w+?)(es|s)$/, (w, stem, end) => (end === "es" && /(ss|x|ch|sh)$/.test(stem) ? stem : stem + (end === "es" ? "e" : "")));
    return single.toLowerCase().replace(/[^a-z0-9]/g, "") === id ? single : null;
  } catch {
    return null;
  }
}

/** English names keyed by collection id ("Durov's Cap" -> "durovscap"); empty if the list is unreachable. */
async function fetchNameList(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const res = await fetchWithTimeout(NAMES_URL);
    if (!res.ok) return map;
    const list = await res.json();
    if (Array.isArray(list)) {
      for (const raw of list) {
        if (typeof raw !== "string") continue;
        const name = raw.replace(/[’‘]/g, "'").trim();
        const id = name.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (id && name.length <= 64) map.set(id, name);
      }
    }
  } catch {
    /* fall back to t.me pages */
  }
  return map;
}

/** A name that is still just the id ("plushpepe") or contains non-Latin letters needs the English one. */
const needsName = (name: string, id: string) => name.toLowerCase() === id || /[^\x20-\x7E]/.test(name);

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

export function starsFromUsd(usd: number, starUsd: number, markupPercent: number): number {
  if (!(usd > 0) || !(starUsd > 0)) return 0;
  return Math.max(1, Math.round((usd / starUsd) * (1 + markupPercent / 100)));
}

export interface MarketSyncResult { added: number; priced: number; renamed: number; total: number; dataDate: string }

let running: Promise<MarketSyncResult> | null = null;

export function syncGiftMarket(): Promise<MarketSyncResult> {
  if (!running) running = doSync().finally(() => { running = null; });
  return running;
}

async function doSync(): Promise<MarketSyncResult> {
  const s = await storage.getSettings() as any;
  const starUsd = Number(s.giftStarUsd ?? 0.015) || 0.015;
  const markup = Number(s.giftMarkupPercent ?? 0) || 0;
  const snapshot = await fetchFloors();
  const existing = new Map((await db.select().from(giftCollections)).map((c) => [c.id, c]));
  const ids = Object.keys(snapshot.floors).filter((id) => /^[a-z0-9]{2,48}$/.test(id));

  // English names for new collections and for ones still named by their id
  const toName = ids.filter((id) => { const c = existing.get(id); return !c || needsName(c.name, id); });
  const list = toName.length ? await fetchNameList() : new Map<string, string>();
  const names = new Map<string, string>();
  for (const id of toName) { const n = list.get(id) ?? KNOWN_NAMES[id]; if (n) names.set(id, n); }
  const rest = toName.filter((id) => !names.has(id));
  console.log(`[gift-market] names: ${toName.length} to resolve, ${names.size} from the list, ${rest.length} via t.me`);
  (await mapLimit(rest, 6, async (id) => [id, (await fetchEnglishName(id)) ?? (await fetchFragmentName(id))] as const))
    .forEach(([id, name]) => { if (name) names.set(id, name); });

  let added = 0, priced = 0, renamed = 0;
  for (const id of ids) {
    const usd = Number(snapshot.floors[id]?.floor_usd ?? 0);
    const price = starsFromUsd(usd, starUsd, markup);
    const current = existing.get(id);
    if (!current) {
      await db.insert(giftCollections).values({
        id, name: names.get(id) ?? id, priceStars: price, imageUrl: collectionThumbUrl(id),
        isActive: false, priceAuto: true, marketFloorUsd: usd || null,
      }).onConflictDoNothing();
      added++;
      continue;
    }
    const patch: Partial<typeof giftCollections.$inferInsert> = { marketFloorUsd: usd || null, updatedAt: new Date() };
    if (current.priceAuto && price > 0) { patch.priceStars = roundMoney(price); priced++; }
    if (!current.imageUrl) patch.imageUrl = collectionThumbUrl(id);
    const name = names.get(id);
    if (name && name !== current.name) { patch.name = name; renamed++; }
    await db.update(giftCollections).set(patch).where(eq(giftCollections.id, id));
  }

  await db.update(settings).set({ giftMarketSyncedAt: new Date(), giftMarketDataDate: snapshot.date } as any).where(eq(settings.id, "global"));
  console.log(`[gift-market] ${ids.length} collections: +${added} new, ${priced} repriced, ${renamed} renamed (data ${snapshot.date})`);
  return { added, priced, renamed, total: ids.length, dataDate: snapshot.date };
}

/** Re-applies the current Star value and markup to the stored market prices (no network). */
export async function repriceFromStoredFloors(): Promise<number> {
  const s = await storage.getSettings() as any;
  const starUsd = Number(s.giftStarUsd ?? 0.015) || 0.015;
  const markup = Number(s.giftMarkupPercent ?? 0) || 0;
  let n = 0;
  for (const c of await db.select().from(giftCollections)) {
    if (!c.priceAuto || !(c.marketFloorUsd && c.marketFloorUsd > 0)) continue;
    await db.update(giftCollections).set({ priceStars: starsFromUsd(c.marketFloorUsd, starUsd, markup), updatedAt: new Date() }).where(eq(giftCollections.id, c.id));
    n++;
  }
  return n;
}

/** Background updates: shortly after start, then every few hours while auto mode is on. */
export function startGiftMarketSync() {
  const tick = async () => {
    try {
      const s = await storage.getSettings() as any;
      if (s.giftMarketAuto === false) return;
      await syncGiftMarket();
    } catch (error) {
      console.warn("[gift-market] sync failed, keeping the last prices:", (error as Error).message);
    }
  };
  setTimeout(tick, 20_000);
  setInterval(tick, SYNC_EVERY_MS);
}
