import { WebSocketServer, WebSocket } from "ws";
import { type Server } from "http";
import { getPokerManager } from "./poker/gameManager";
import { getPokerBotManager } from "./poker/pokerBotManager";
import type { PokerGameState, PokerAction } from "@shared/schema";
import { storage } from "./storage";
import { verifySessionToken } from "./auth";
import { secureId } from "./rng";

interface ConnectedClient {
  ws: WebSocket;
  odejs: string | null; // set only after a valid session token (A-05)
  username: string;
  photoUrl: string | null;
  tableId?: string;
  messageTimestamps: number[];
}

interface LiveBet {
  id: string;
  odejs: string;
  username: string;
  photoUrl: string | null;
  gameType: string;
  amount: number;
  payout: number;
  isWin: boolean;
  timestamp: number;
}

interface OnlineStats {
  onlineCount: number;
  recentBets: LiveBet[];
}

const DISCONNECT_TIMEOUT_SECONDS = 20;
const MAX_MESSAGE_BYTES = 16 * 1024;
const RATE_WINDOW_MS = 1000;
const RATE_MAX_MESSAGES = 20;
const ALLOWED_POKER_ACTIONS = new Set(["fold", "check", "call", "bet", "raise", "all_in", "allin"]);

type Manager = ReturnType<typeof getPokerManager>;

class GameWebSocket {
  private wss: WebSocketServer | null = null;
  private clients: Map<string, ConnectedClient> = new Map();
  private recentBets: LiveBet[] = [];
  private maxRecentBets = 50;
  private tableSubscriptions: Map<string, Set<string>> = new Map();
  private lobbySubscribers: Set<string> = new Set();
  private disconnectTimers: Map<string, NodeJS.Timeout> = new Map();

  setup(server: Server) {
    this.wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_MESSAGE_BYTES });

    const pokerManager = getPokerManager(
      (tableId, state) => this.broadcastPokerState(tableId, state),
      // A player leaves the table with `amount` chips: deactivate the seat and credit exactly once.
      async (odejs, amount, tableId) => {
        try {
          if (await storage.cashOutSeat(tableId, odejs, amount)) {
            await storage.refreshTablePlayerCount(tableId);
            this.broadcastLobbyUpdate();
          }
        } catch (error) {
          console.error(`Poker cash-out failed for ${odejs} at ${tableId}:`, error);
        }
      },
      async (tableId, odejs, seatNumber) => {
        try {
          await storage.cashOutSeat(tableId, odejs, 0);
          await storage.refreshTablePlayerCount(tableId);
        } catch (error) {
          console.error("Kick cleanup failed:", error);
        }
        this.broadcastToPlayer(tableId, odejs, { type: "kicked", reason: "zero_chips", seatNumber, message: "Вы были удалены из-за нулевого баланса" });
        this.broadcastLobbyUpdate();
      },
    );

    // P-03 / P-05: after every hand the stacks and the rake are persisted.
    pokerManager.setHandCompleteCallback(async (record, stacks) => {
      try {
        await storage.recordPokerHand(record);
        for (const s of stacks) {
          if (!s.odejs.startsWith("bot_")) await storage.updatePlayerChipStack(record.tableId, s.odejs, s.chipStack);
        }
      } catch (error) {
        console.error("Failed to persist poker hand:", error);
      }
    });

    const botManager = getPokerBotManager(pokerManager, storage);
    if (botManager) {
      pokerManager.setBotTurnCallback((tableId, seatNumber, state) => botManager.onBotTurn(tableId, seatNumber, state));
    }

    this.wss.on("connection", (ws) => {
      const clientId = secureId("client");
      this.clients.set(clientId, { ws, odejs: null, username: "Anonymous", photoUrl: null, messageTimestamps: [] });
      let queue: Promise<void> = Promise.resolve();

      ws.on("message", (data) => {
        const client = this.clients.get(clientId);
        if (!client) return;
        const now = Date.now();
        client.messageTimestamps = client.messageTimestamps.filter((t) => now - t < RATE_WINDOW_MS);
        client.messageTimestamps.push(now);
        if (client.messageTimestamps.length > RATE_MAX_MESSAGES) {
          this.send(ws, { type: "error", message: "Слишком много запросов" });
          return;
        }
        let message: any;
        try {
          message = JSON.parse(data.toString());
        } catch {
          return;
        }
        if (!message || typeof message !== "object" || typeof message.type !== "string") return;
        // Messages of one client are handled in order, so "auth" finishes before the next message runs.
        queue = queue
          .then(() => this.handleMessage(clientId, ws, message, pokerManager))
          .catch((error) => {
            console.error(`[WebSocket] Error in ${message.type}:`, error);
            this.send(ws, { type: "error", message: "Внутренняя ошибка сервера" });
          });
      });

      ws.on("close", () => {
        const client = this.clients.get(clientId);
        if (client?.tableId && client.odejs) {
          this.startDisconnectTimer(client.odejs, client.tableId, pokerManager);
          this.unsubscribeFromTable(clientId, client.tableId);
        }
        this.clients.delete(clientId);
        this.lobbySubscribers.delete(clientId);
        this.broadcastOnlineCount();
      });

      ws.on("error", (error) => {
        console.error("WebSocket error:", error.message);
      });

      this.send(ws, { type: "connected", clientId, onlineCount: this.clients.size, recentBets: this.recentBets.slice(0, 20) });
    });

    console.log("WebSocket server initialized on /ws");
  }

  private send(ws: WebSocket, data: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(data));
      } catch {
        /* ignore */
      }
    }
  }

  private requireAuth(clientId: string): ConnectedClient | null {
    const client = this.clients.get(clientId);
    if (!client || !client.odejs) {
      if (client) this.send(client.ws, { type: "error", message: "Требуется авторизация" });
      return null;
    }
    return client;
  }

  private async handleMessage(clientId: string, ws: WebSocket, message: any, pokerManager: Manager) {
    switch (message.type) {
      case "auth":
        await this.handleAuth(clientId, message);
        break;
      case "ping":
        this.send(ws, { type: "pong" });
        break;
      case "join_table":
        await this.handleJoinTable(clientId, message, pokerManager);
        break;
      case "leave_table":
        await this.handleLeaveTable(clientId, message, pokerManager);
        break;
      case "poker_action":
        this.handlePokerAction(clientId, message, pokerManager);
        break;
      case "sit_down":
        await this.handleSitDown(clientId, message, pokerManager);
        break;
      case "stand_up":
        await this.handleStandUp(clientId, message, pokerManager);
        break;
      case "sit_out":
        this.handleSitOut(clientId, message, pokerManager);
        break;
      case "reveal_cards":
        this.handleRevealCards(clientId, message, pokerManager);
        break;
      case "reaction":
        this.handleReaction(clientId, message, pokerManager);
        break;
      case "subscribe_lobby":
        this.lobbySubscribers.add(clientId);
        break;
      case "unsubscribe_lobby":
        this.lobbySubscribers.delete(clientId);
        break;
      case "request_state":
        this.handleRequestState(clientId, message, pokerManager);
        break;
      case "run_it_twice_vote":
        this.handleRunItTwiceVote(clientId, message, pokerManager);
        break;
    }
  }

  /** A-05: identity only from a signed session token, never from message fields. */
  private async handleAuth(clientId: string, message: any) {
    const client = this.clients.get(clientId);
    if (!client) return;
    const userId = verifySessionToken(typeof message.token === "string" ? message.token : null);
    if (!userId) {
      this.send(client.ws, { type: "auth_error", message: "Invalid session" });
      return;
    }
    const user = await storage.getUser(userId);
    if (!user) {
      this.send(client.ws, { type: "auth_error", message: "Invalid session" });
      return;
    }
    client.odejs = user.id;
    client.username = user.username || user.firstName || "Player";
    client.photoUrl = user.photoUrl || null;
    this.send(client.ws, { type: "auth_ok", odejs: user.id });
    this.broadcastOnlineCount();
  }

  private ownsSeat(pokerManager: Manager, tableId: unknown, seatNumber: unknown, odejs: string): boolean {
    if (typeof tableId !== "string" || typeof seatNumber !== "number") return false;
    const player = pokerManager.getPlayerBySeat(tableId, seatNumber);
    return !!player && player.odejs === odejs;
  }

  private handleRequestState(clientId: string, message: any, pokerManager: Manager) {
    const client = this.clients.get(clientId);
    if (!client || typeof message.tableId !== "string") return;
    const state = pokerManager.getState(message.tableId, client.odejs ?? undefined);
    if (state) this.send(client.ws, { type: "poker_state", state });
  }

  private handleRunItTwiceVote(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client) return;
    const { tableId, seatNumber, choice } = message;
    if (!this.ownsSeat(pokerManager, tableId, seatNumber, client.odejs!)) {
      this.send(client.ws, { type: "error", message: "Это не ваше место" });
      return;
    }
    if (choice !== 1 && choice !== 2) {
      this.send(client.ws, { type: "error", message: "Неверный выбор" });
      return;
    }
    if (!pokerManager.recordRunItTwiceVote(tableId, seatNumber, choice)) {
      this.send(client.ws, { type: "error", message: "Не удалось записать голос" });
    }
  }

  private handleRevealCards(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client) return;
    const { tableId, seatNumber } = message;
    if (!this.ownsSeat(pokerManager, tableId, seatNumber, client.odejs!)) {
      this.send(client.ws, { type: "error", message: "Это не ваше место" });
      return;
    }
    if (!pokerManager.revealCards(tableId, seatNumber)) {
      this.send(client.ws, { type: "error", message: "Невозможно показать карты" });
    }
  }

  broadcastLobbyUpdate() {
    const message = { type: "lobby_update" };
    this.lobbySubscribers.forEach((clientId) => {
      const client = this.clients.get(clientId);
      if (client) this.send(client.ws, message);
    });
  }

  private handleReaction(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client) return;
    const { tableId, emoji, reactionId, seatNumber } = message;
    const reaction = reactionId || emoji;
    if (typeof reaction !== "string" || reaction.length > 32) return;
    if (!this.ownsSeat(pokerManager, tableId, seatNumber, client.odejs!)) return;

    const payload = { type: "reaction", reactionId: reaction, emoji: reaction, seatNumber, username: client.username };
    this.tableSubscriptions.get(tableId)?.forEach((subId) => {
      const sub = this.clients.get(subId);
      if (sub) this.send(sub.ws, payload);
    });
  }

  private startDisconnectTimer(odejs: string, tableId: string, pokerManager: Manager) {
    this.cancelDisconnectTimer(odejs);
    pokerManager.markPlayerDisconnected(odejs);
    const timer = setTimeout(() => {
      this.disconnectTimers.delete(odejs);
      // removePlayerByUser folds, awards the pot if needed and cashes out through the callback.
      if (pokerManager.removePlayerByUser(tableId, odejs)) {
        this.broadcastLobbyUpdate();
      }
    }, DISCONNECT_TIMEOUT_SECONDS * 1000);
    this.disconnectTimers.set(odejs, timer);
  }

  private cancelDisconnectTimer(odejs: string) {
    const timer = this.disconnectTimers.get(odejs);
    if (timer) {
      clearTimeout(timer);
      this.disconnectTimers.delete(odejs);
    }
  }

  /** Brings the in-memory table in line with the paid seats in the DB (restarts / reconnects). */
  private async syncTableFromDb(tableId: string, pokerManager: Manager): Promise<boolean> {
    const table = await storage.getPokerTable(tableId);
    if (!table) return false;
    pokerManager.getOrCreateTable(tableId, table.smallBlind, table.bigBlind, table.rakePercent, table.rakeCap, table.maxSeats);
    const dbSeats = await storage.getTableSeats(tableId);
    const inManager = new Set(pokerManager.getState(tableId)?.players.map((p) => p.odejs) || []);
    for (const seat of dbSeats) {
      if (inManager.has(seat.odejs) || seat.chipStack <= 0) continue;
      const user = await storage.getUser(seat.odejs);
      pokerManager.addPlayer(tableId, {
        odejs: seat.odejs,
        username: user?.username || user?.firstName || `Player ${seat.seatNumber + 1}`,
        photoUrl: user?.photoUrl || undefined,
        seatNumber: seat.seatNumber,
        chipStack: seat.chipStack,
        isSittingOut: false,
      });
    }
    return true;
  }

  private async handleJoinTable(clientId: string, message: any, pokerManager: Manager) {
    const client = this.clients.get(clientId);
    if (!client || typeof message.tableId !== "string") return;
    const tableId = message.tableId;

    if (client.odejs) {
      this.cancelDisconnectTimer(client.odejs);
      pokerManager.markPlayerReconnected(client.odejs);
    }
    if (client.tableId && client.tableId !== tableId) this.unsubscribeFromTable(clientId, client.tableId);
    client.tableId = tableId;
    this.subscribeToTable(clientId, tableId);

    if (await this.syncTableFromDb(tableId, pokerManager)) {
      if (pokerManager.canStartHand(tableId)) setTimeout(() => pokerManager.startNewHand(tableId), 500);
    }
    const state = pokerManager.getState(tableId, client.odejs ?? undefined);
    if (state) this.send(client.ws, { type: "poker_state", state });
  }

  private async handleLeaveTable(clientId: string, message: any, pokerManager: Manager) {
    const client = this.clients.get(clientId);
    if (!client || typeof message.tableId !== "string") return;
    const tableId = message.tableId;
    if (client.odejs && message.seatNumber !== undefined) {
      if (pokerManager.removePlayerByUser(tableId, client.odejs)) this.broadcastLobbyUpdate();
    }
    this.unsubscribeFromTable(clientId, tableId);
    client.tableId = undefined;
  }

  /**
   * P-01: sitting down never creates chips. The buy-in is paid via POST /api/poker/tables/:id/sit;
   * here we only make sure the paid DB seat is present in the game engine.
   */
  private async handleSitDown(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client || typeof message.tableId !== "string") return;
    const tableId = message.tableId;
    const seat = await storage.getPlayerSeat(tableId, client.odejs!);
    if (!seat) {
      this.send(client.ws, { type: "error", message: "Сначала займите место (buy-in)" });
      return;
    }
    await this.syncTableFromDb(tableId, pokerManager);
    const state = pokerManager.getStateForBroadcast(tableId);
    if (state) this.broadcastPokerState(tableId, state);
    this.broadcastLobbyUpdate();
    if (pokerManager.canStartHand(tableId)) setTimeout(() => pokerManager.startNewHand(tableId), 800);
  }

  private async handleStandUp(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client || typeof message.tableId !== "string") return;
    if (pokerManager.removePlayerByUser(message.tableId, client.odejs!)) this.broadcastLobbyUpdate();
  }

  private handleSitOut(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client) return;
    const { tableId, seatNumber, sitOut } = message;
    if (!this.ownsSeat(pokerManager, tableId, seatNumber, client.odejs!)) {
      this.send(client.ws, { type: "error", message: "Недействительный запрос" });
      return;
    }
    pokerManager.setSitOut(tableId, seatNumber, !!sitOut);
  }

  private handlePokerAction(clientId: string, message: any, pokerManager: Manager) {
    const client = this.requireAuth(clientId);
    if (!client) return;
    const { tableId, seatNumber, action, amount } = message;
    if (!this.ownsSeat(pokerManager, tableId, seatNumber, client.odejs!)) {
      this.send(client.ws, { type: "error", message: "Это не ваше место" });
      return;
    }
    if (typeof action !== "string" || !ALLOWED_POKER_ACTIONS.has(action)) return;
    if (amount !== undefined && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)) return;

    pokerManager.handleAction(tableId, seatNumber, action as PokerAction, amount);
    const state = pokerManager.getStateForBroadcast(tableId);
    if (state) this.broadcastPokerState(tableId, state);
  }

  private subscribeToTable(clientId: string, tableId: string) {
    if (!this.tableSubscriptions.has(tableId)) this.tableSubscriptions.set(tableId, new Set());
    this.tableSubscriptions.get(tableId)!.add(clientId);
  }

  private unsubscribeFromTable(clientId: string, tableId: string) {
    const subscribers = this.tableSubscriptions.get(tableId);
    if (!subscribers) return;
    subscribers.delete(clientId);
    if (subscribers.size === 0) this.tableSubscriptions.delete(tableId);
  }

  private broadcastPokerState(tableId: string, state: PokerGameState) {
    const subscribers = this.tableSubscriptions.get(tableId);
    if (!subscribers) return;
    const revealed = new Set<number>((state as any).revealedSeats || []);

    subscribers.forEach((clientId) => {
      const client = this.clients.get(clientId);
      if (!client) return;
      // Own cards always; opponents' only at showdown (not folded) or when they chose to reveal (P-09).
      const personalized = {
        ...state,
        players: state.players.map((p) => {
          const isMe = !!client.odejs && p.odejs === client.odejs;
          const showCards = isMe || (state.status === "showdown" && !p.isFolded) || revealed.has(p.seatNumber);
          return {
            ...p,
            holeCards: showCards ? p.holeCards : undefined,
            hasCards: !!(p.holeCards && p.holeCards.length === 2),
            handStrength: isMe ? p.handStrength : undefined,
          };
        }),
      };
      this.send(client.ws, { type: "poker_state", state: personalized });
    });
  }

  private broadcastToPlayer(tableId: string, odejs: string, data: unknown) {
    this.tableSubscriptions.get(tableId)?.forEach((clientId) => {
      const client = this.clients.get(clientId);
      if (client && client.odejs === odejs) this.send(client.ws, data);
    });
  }

  broadcastBet(bet: Omit<LiveBet, "id" | "timestamp">) {
    const liveBet: LiveBet = { id: secureId("bet"), ...bet, timestamp: Date.now() };
    this.recentBets.unshift(liveBet);
    if (this.recentBets.length > this.maxRecentBets) this.recentBets = this.recentBets.slice(0, this.maxRecentBets);
    this.broadcast({ type: "new_bet", bet: liveBet });
  }

  private broadcastOnlineCount() {
    this.broadcast({ type: "online_count", count: this.clients.size });
  }

  private broadcast(data: unknown) {
    if (!this.wss) return;
    const message = JSON.stringify(data);
    this.wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) client.send(message);
    });
  }

  getStats(): OnlineStats {
    return { onlineCount: this.clients.size, recentBets: this.recentBets.slice(0, 20) };
  }

  forcePokerStateBroadcast(tableId: string, state: PokerGameState | null) {
    if (state) this.broadcastPokerState(tableId, state);
  }

  broadcastSpinGoMatch(match: any) {
    this.broadcast({
      type: "spingo_match_created",
      match: {
        matchId: match.matchId,
        buyIn: match.buyIn,
        multiplier: match.multiplier,
        prizePool: match.prizePool,
        status: match.status,
        players: match.players.map((p: any) => ({ username: p.username, photoUrl: p.photoUrl })),
        payoutStructure: match.payoutStructure,
      },
    });
  }

  broadcastSpinGoQueue(configId: string, queue: any) {
    this.broadcast({
      type: "spingo_queue_update",
      configId,
      queueSize: queue.players.length,
      players: queue.players.map((p: any) => ({ username: p.username, photoUrl: p.photoUrl })),
    });
  }
}

export const gameSocket = new GameWebSocket();
