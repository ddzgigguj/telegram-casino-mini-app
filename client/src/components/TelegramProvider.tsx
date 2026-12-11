import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { USER_QUERY_KEY, getAuthToken, setAuthToken } from "@/lib/auth";
import type { User } from "@shared/schema";

interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

interface TelegramTheme {
  colorScheme: "light" | "dark";
  bgColor: string;
  textColor: string;
  hintColor: string;
  linkColor: string;
  buttonColor: string;
  buttonTextColor: string;
  secondaryBgColor: string;
}

type AuthStatus = "pending" | "authenticated" | "unauthenticated";

interface TelegramContextType {
  telegramUser: TelegramUser | null;
  user: User | null;
  theme: TelegramTheme;
  isReady: boolean;
  isTelegram: boolean;
  isLoading: boolean;
  authStatus: AuthStatus;
  hapticFeedback: (type: "light" | "medium" | "heavy" | "rigid" | "soft") => void;
  showAlert: (message: string) => void;
  showConfirm: (message: string) => Promise<boolean>;
  expand: () => void;
  close: () => void;
  /** Local display update only; the server is the source of truth for balances (A-02). */
  updateBalance: (newBalance: number) => void;
  refetchUser: () => void;
  showBackButton: (onClick: () => void) => void;
  hideBackButton: () => void;
  showMainButton: (text: string, onClick: () => void) => void;
  hideMainButton: () => void;
  setMainButtonLoading: (loading: boolean) => void;
  shareGameResult: (text: string) => void;
  /** Local development only (A-06): signs in as another dev account via /api/auth/dev. */
  switchDevAccount: (username: string) => void;
}

const defaultTheme: TelegramTheme = {
  colorScheme: "dark",
  bgColor: "#111827",
  textColor: "#f3f4f6",
  hintColor: "#9ca3af",
  linkColor: "#10b981",
  buttonColor: "#10b981",
  buttonTextColor: "#ffffff",
  secondaryBgColor: "#1f2937",
};

const TelegramContext = createContext<TelegramContextType>({
  telegramUser: null,
  user: null,
  theme: defaultTheme,
  isReady: false,
  isTelegram: false,
  isLoading: true,
  authStatus: "pending",
  hapticFeedback: () => {},
  showAlert: () => {},
  showConfirm: async () => false,
  expand: () => {},
  close: () => {},
  updateBalance: () => {},
  refetchUser: () => {},
  showBackButton: () => {},
  hideBackButton: () => {},
  showMainButton: () => {},
  hideMainButton: () => {},
  setMainButtonLoading: () => {},
  shareGameResult: () => {},
  switchDevAccount: () => {},
});

export function useTelegram() {
  return useContext(TelegramContext);
}

const DEV_USERNAME_KEY = "dev_telegram_username";

function getWebApp(): any {
  return (window as any).Telegram?.WebApp;
}

export function TelegramProvider({ children }: { children: ReactNode }) {
  const [telegramUser, setTelegramUser] = useState<TelegramUser | null>(null);
  const [theme, setTheme] = useState<TelegramTheme>(defaultTheme);
  const [isReady, setIsReady] = useState(false);
  const [isTelegram, setIsTelegram] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("pending");
  const queryClient = useQueryClient();

  const signIn = useCallback(async (endpoint: string, body: unknown) => {
    try {
      const res = await apiRequest("POST", endpoint, body);
      const data = (await res.json()) as { token: string; user: User };
      setAuthToken(data.token);
      queryClient.setQueryData(USER_QUERY_KEY, data.user);
      setAuthStatus("authenticated");
    } catch (error) {
      console.error("Sign-in failed:", error);
      setAuthToken(null);
      setAuthStatus("unauthenticated");
    }
  }, [queryClient]);

  useEffect(() => {
    const tg = getWebApp();
    const initData: string | undefined = tg?.initData;

    if (tg && initData) {
      setIsTelegram(true);
      tg.ready();
      tg.expand();
      if (tg.initDataUnsafe?.user) setTelegramUser(tg.initDataUnsafe.user);

      const updateTheme = () => {
        const next: TelegramTheme = {
          colorScheme: tg.colorScheme || "dark",
          bgColor: tg.themeParams?.bg_color || defaultTheme.bgColor,
          textColor: tg.themeParams?.text_color || defaultTheme.textColor,
          hintColor: tg.themeParams?.hint_color || defaultTheme.hintColor,
          linkColor: tg.themeParams?.link_color || defaultTheme.linkColor,
          buttonColor: tg.themeParams?.button_color || defaultTheme.buttonColor,
          buttonTextColor: tg.themeParams?.button_text_color || defaultTheme.buttonTextColor,
          secondaryBgColor: tg.themeParams?.secondary_bg_color || defaultTheme.secondaryBgColor,
        };
        setTheme(next);
        document.documentElement.classList.toggle("light", next.colorScheme === "light");
        document.documentElement.classList.toggle("dark", next.colorScheme !== "light");
      };
      updateTheme();
      tg.onEvent("themeChanged", updateTheme);
      try {
        tg.setHeaderColor(tg.themeParams?.bg_color || "#111827");
        tg.setBackgroundColor(tg.themeParams?.bg_color || "#111827");
      } catch {
        /* not supported */
      }

      // A-01: the server verifies the signed initData and issues a session token.
      signIn("/api/auth/telegram", { initData }).finally(() => setIsReady(true));
      return () => tg.offEvent("themeChanged", updateTheme);
    }

    document.documentElement.classList.add("dark");
    document.documentElement.classList.remove("light");

    // Outside Telegram: only local development builds may use a dev account (A-06).
    if (import.meta.env.DEV) {
      const username = localStorage.getItem(DEV_USERNAME_KEY) || "dev_player";
      setTelegramUser({ id: 0, first_name: username, username });
      signIn("/api/auth/dev", { username }).finally(() => setIsReady(true));
    } else {
      setAuthStatus("unauthenticated");
      setIsReady(true);
    }
  }, [signIn]);

  const { data: user, isLoading: userLoading, refetch } = useQuery<User>({
    queryKey: USER_QUERY_KEY,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/auth/me");
      return res.json();
    },
    enabled: authStatus === "authenticated" && !!getAuthToken(),
    staleTime: 5000,
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!user?.id) return;
    const sendHeartbeat = () => {
      fetch(`/api/users/${user.id}/heartbeat`, { method: "POST" }).catch(() => {});
    };
    sendHeartbeat();
    const interval = setInterval(sendHeartbeat, 60000);
    return () => clearInterval(interval);
  }, [user?.id]);

  const updateBalance = (newBalance: number) => {
    queryClient.setQueryData<User>(USER_QUERY_KEY, (prev) => (prev ? { ...prev, balance: newBalance } : prev));
    queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
  };

  const hapticFeedback = (type: "light" | "medium" | "heavy" | "rigid" | "soft") => {
    getWebApp()?.HapticFeedback?.impactOccurred(type);
  };

  const showAlert = (message: string) => {
    const tg = getWebApp();
    if (tg?.showAlert) tg.showAlert(message);
    else alert(message);
  };

  const showConfirm = (message: string): Promise<boolean> =>
    new Promise((resolve) => {
      const tg = getWebApp();
      if (tg?.showConfirm) tg.showConfirm(message, (ok: boolean) => resolve(ok));
      else resolve(window.confirm(message));
    });

  const expand = () => getWebApp()?.expand?.();
  const close = () => getWebApp()?.close?.();

  const showBackButton = (onClick: () => void) => {
    const tg = getWebApp();
    if (tg?.BackButton) {
      tg.BackButton.show();
      tg.BackButton.onClick(onClick);
    }
  };

  const hideBackButton = () => {
    const tg = getWebApp();
    if (tg?.BackButton) {
      tg.BackButton.hide();
      tg.BackButton.offClick();
    }
  };

  const showMainButton = (text: string, onClick: () => void) => {
    const tg = getWebApp();
    if (tg?.MainButton) {
      tg.MainButton.setText(text);
      tg.MainButton.show();
      tg.MainButton.onClick(onClick);
    }
  };

  const hideMainButton = () => {
    const tg = getWebApp();
    if (tg?.MainButton) {
      tg.MainButton.hide();
      tg.MainButton.offClick();
    }
  };

  const setMainButtonLoading = (loading: boolean) => {
    const tg = getWebApp();
    if (tg?.MainButton) {
      if (loading) tg.MainButton.showProgress();
      else tg.MainButton.hideProgress();
    }
  };

  const shareGameResult = (text: string) => {
    const tg = getWebApp();
    if (tg?.switchInlineQuery) tg.switchInlineQuery(text, ["users", "groups", "channels"]);
    else if (navigator.share) navigator.share({ text });
    else {
      navigator.clipboard?.writeText(text);
      showAlert("Result copied to clipboard!");
    }
  };

  const switchDevAccount = (username: string) => {
    if (isTelegram || !import.meta.env.DEV) return;
    const clean = username.replace("@", "").trim() || "dev_player";
    localStorage.setItem(DEV_USERNAME_KEY, clean);
    setTelegramUser({ id: 0, first_name: clean, username: clean });
    setAuthStatus("pending");
    signIn("/api/auth/dev", { username: clean });
  };

  return (
    <TelegramContext.Provider
      value={{
        telegramUser,
        user: user || null,
        theme,
        isReady,
        isTelegram,
        isLoading: authStatus === "pending" || (authStatus === "authenticated" && userLoading),
        authStatus,
        hapticFeedback,
        showAlert,
        showConfirm,
        expand,
        close,
        updateBalance,
        refetchUser: () => { refetch(); },
        showBackButton,
        hideBackButton,
        showMainButton,
        hideMainButton,
        setMainButtonLoading,
        shareGameResult,
        switchDevAccount,
      }}
    >
      {children}
    </TelegramContext.Provider>
  );
}
