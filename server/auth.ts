import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { User } from "@shared/schema";
import { storage } from "./storage";

// A-01..A-05: identity comes only from a verified Telegram initData -> signed session token.
// Nothing the client puts in the body, URL or headers can choose who the request acts for.

declare module "express-serve-static-core" {
  interface Request {
    userId?: string;
    adminUser?: User;
  }
}

const SESSION_TTL_SECONDS = 24 * 60 * 60;
const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;

export function getBotToken(): string | undefined {
  return process.env.TELEGRAM_BOT_TOKEN || undefined;
}

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const botToken = getBotToken();
  if (botToken) {
    return createHmac("sha256", "session-secret").update(botToken).digest("hex");
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET or TELEGRAM_BOT_TOKEN must be set in production");
  }
  return "development-only-insecure-session-secret";
}

export function assertAuthConfig(): void {
  getSessionSecret();
  if (process.env.NODE_ENV === "production" && !getBotToken()) {
    throw new Error("TELEGRAM_BOT_TOKEN must be set in production (needed to verify Telegram initData)");
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string): string {
  return createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
}

export function createSessionToken(userId: string): string {
  const payload = base64url(JSON.stringify({ uid: userId, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS }));
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== "string") return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;

  const expected = Buffer.from(sign(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
    if (typeof data.uid !== "string" || typeof data.exp !== "number") return null;
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return data.uid;
  } catch {
    return null;
  }
}

export interface TelegramInitUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
}

/**
 * Verifies Telegram WebApp initData as described in
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
export function verifyTelegramInitData(initData: string, botToken: string): { user: TelegramInitUser; startParam?: string } | null {
  if (!initData || typeof initData !== "string") return null;

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  params.delete("hash");

  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const calculated = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");

  const a = Buffer.from(calculated, "hex");
  const b = Buffer.from(hash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const authDate = Number(params.get("auth_date"));
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > INIT_DATA_MAX_AGE_SECONDS) return null;

  const rawUser = params.get("user");
  if (!rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as TelegramInitUser;
    if (!user || typeof user.id !== "number") return null;
    return { user, startParam: params.get("start_param") || undefined };
  } catch {
    return null;
  }
}

export function isDevLoginAllowed(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ALLOW_DEV_LOGIN === "true";
}

// Routes reachable without a session (read-only public data and the login itself).
const PUBLIC_ROUTES: Array<{ method: string; pattern: RegExp }> = [
  { method: "POST", pattern: /^\/api\/auth\/(telegram|dev)$/ },
  { method: "GET", pattern: /^\/api\/games$/ },
  { method: "GET", pattern: /^\/api\/games-status$/ },
  { method: "GET", pattern: /^\/api\/deposit-addresses$/ },
  { method: "GET", pattern: /^\/api\/settings\/public$/ },
  { method: "GET", pattern: /^\/api\/bets\/recent$/ },
  { method: "GET", pattern: /^\/api\/stats\/online$/ },
  { method: "GET", pattern: /^\/api\/chat\/messages$/ },
  { method: "GET", pattern: /^\/api\/poker\/tables(\/[^/]+)?$/ },
  { method: "GET", pattern: /^\/api\/tournaments(\/[^/]+)?$/ },
  { method: "GET", pattern: /^\/api\/raffles\/(active|[^/]+(\/(winners|entries))?)$/ },
  { method: "GET", pattern: /^\/api\/spingo\/queues$/ },
];

function isPublicRoute(req: Request): boolean {
  const path = req.baseUrl + req.path;
  return PUBLIC_ROUTES.some((r) => r.method === req.method && r.pattern.test(path));
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim();
}

/** Mounted on /api: resolves the session and rejects anonymous calls to private routes. */
export const authenticate: RequestHandler = (req, res, next) => {
  const userId = verifySessionToken(readBearer(req));
  if (userId) req.userId = userId;

  if (!userId && !isPublicRoute(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  // Player-facing routes historically take the player id from the body.
  // Overwrite it with the session identity so a client cannot act for someone else.
  const fullPath = req.baseUrl + req.path;
  if (userId && req.body && typeof req.body === "object" && !fullPath.startsWith("/api/admin/")) {
    req.body.odejs = userId;
    req.body.userId = userId;
  }
  next();
};

/** Route params that name a user must be the caller (admins use /api/admin/* instead). */
export function requireSelf(paramName: string): RequestHandler {
  return (req, res, next) => {
    if (!req.userId || req.params[paramName] !== req.userId) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }
    next();
  };
}

/** A-03/A-04/S-03: admin rights only from the session user's isAdmin flag in the database. */
export const checkAdmin: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!req.userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    const admin = await storage.getUser(req.userId);
    if (!admin || admin.isAdmin !== true) {
      res.status(403).json({ error: "Forbidden - Admin access required" });
      return;
    }
    req.adminUser = admin;
    next();
  } catch (error) {
    next(error);
  }
};
