// Session token issued by POST /api/auth/telegram (verified initData) or /api/auth/dev (local only).
// Every request to our own /api is sent with "Authorization: Bearer <token>".

const STORAGE_KEY = "casino_session_token";

/** Query key of the signed-in user (C-02: one key used everywhere). */
export const USER_QUERY_KEY = ["/api/auth/me"] as const;

let token: string | null = (() => {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
})();

export function getAuthToken(): string | null {
  return token;
}

export function setAuthToken(value: string | null) {
  token = value;
  try {
    if (value) sessionStorage.setItem(STORAGE_KEY, value);
    else sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* storage may be unavailable inside some webviews */
  }
}

function isOwnApi(input: RequestInfo | URL): boolean {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  try {
    const url = new URL(raw, window.location.origin);
    return url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

let installed = false;

/** Adds the session token to every fetch() aimed at our own /api (covers code that calls fetch directly). */
export function installAuthFetch() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!token || !isOwnApi(input)) return originalFetch(input, init);
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    if (!headers.has("Authorization")) headers.set("Authorization", `Bearer ${token}`);
    return originalFetch(input, { ...init, headers });
  };
}

/** A-05: the WebSocket session is identified only by the signed token. Send this first after "open". */
export function sendSocketAuth(ws: WebSocket) {
  if (token && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: "auth", token }));
  }
}