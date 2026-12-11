import { type Server } from "node:http";

import express, { type Express, type Request, type Response, type NextFunction } from "express";

import { registerRoutes } from "./routes";
import { runMigrations } from "./db";
import { initTelegramBot, getBot } from "./telegramBot";
import { handleBusinessConnection, startGiftSync } from "./gifts";
import { initSpinGoManager } from "./poker/spinGoManager";
import { gameSocket } from "./websocket";
import { assertAuthConfig } from "./auth";
import { storage } from "./storage";
import { SPIN_GO_ENABLED } from "@shared/schema";

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}

export const app = express();

app.disable("x-powered-by");
if (process.env.TRUST_PROXY !== "false") app.set("trust proxy", 1);

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

/**
 * S-07: simple fixed-window rate limit per client IP (in memory, no extra dependency).
 * Game/money endpoints get a tighter budget than read-only ones.
 */
function rateLimit(windowMs: number, max: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  setInterval(() => {
    const now = Date.now();
    hits.forEach((v, k) => { if (v.resetAt <= now) hits.delete(k); });
  }, windowMs).unref();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count++;
    if (entry.count > max) {
      res.setHeader("Retry-After", Math.ceil((entry.resetAt - now) / 1000));
      return res.status(429).json({ error: "Too many requests" });
    }
    next();
  };
}

app.use("/api/auth", rateLimit(60_000, 30));
app.use("/api/games", rateLimit(10_000, 60));
app.use(["/api/wallet", "/api/promo", "/api/stars", "/api/wheel", "/api/users"], rateLimit(60_000, 60));
app.use("/api", rateLimit(60_000, 600));

// Request log without bodies (no balances, tokens or personal data in logs)
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api")) {
      log(`${req.method} ${req.path} ${res.statusCode} in ${Date.now() - start}ms`);
    }
  });
  next();
});

export default async function runApp(setup: (app: Express, server: Server) => Promise<void>) {
  assertAuthConfig();
  await runMigrations();

  // Money left in flight by a restart is returned to the players.
  try {
    const refunded = await storage.refundStaleGameRounds(10);
    if (refunded > 0) log(`Refunded ${refunded} unfinished game rounds`, "startup");
    const spinGoRefunds = await storage.refundUnfinishedSpinGoBuyIns();
    if (spinGoRefunds > 0) log(`Refunded Spin&Go buy-ins for ${spinGoRefunds} players`, "startup");
  } catch (error) {
    console.error("Startup refund check failed:", error);
  }

  initTelegramBot();
  // NFT gifts: the admin connects the bot to a Telegram Business account; gifts are synced every 30 s
  getBot()?.on("business_connection" as any, (connection: any) => { void handleBusinessConnection(connection); });
  startGiftSync();

  if (SPIN_GO_ENABLED) {
    initSpinGoManager(
      (match) => gameSocket.broadcastSpinGoMatch(match),
      (configId, queue) => gameSocket.broadcastSpinGoQueue(configId, queue),
    );
  }

  const server = await registerRoutes(app);

  // Unknown API routes return JSON 404 instead of the SPA's index.html
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found" });
  });

  await setup(app, server);

  // Last: error handler (no re-throw, no internal details to the client)
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    if (status >= 500) console.error("Unhandled error:", err);
    if (res.headersSent) return;
    res.status(status).json({ error: status >= 500 ? "Internal Server Error" : err?.message || "Request error" });
  });

  const port = parseInt(process.env.PORT || "5000", 10);
  server.listen({ port, host: "0.0.0.0", reusePort: process.env.REUSE_PORT === "true" }, () => {
    log(`serving on port ${port}`);
  });
}
