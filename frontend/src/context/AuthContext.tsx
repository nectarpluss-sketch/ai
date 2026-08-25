import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, AppStateStatus } from "react-native";

import { api, getToken, setToken, clearToken } from "@/src/api/client";
import { storage } from "@/src/utils/storage";

type User = { id: string; email: string; name?: string; plan?: string; role?: string; credits?: number };

type AuthState = {
  user: User | null;
  token: string | null;
  loading: boolean;
  lastCheckedAt: Date | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, name?: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
};

const AuthCtx = createContext<AuthState>(null as never);

// Cached last-known user object — restored INSTANTLY on cold start so the app
// never bounces users back to the login screen while `/api/auth/me` is still
// in flight. Serialised as JSON via storage.setItem (which JSON-stringifies).
const USER_CACHE_KEY = "aim580_user_cache_v1";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setTok] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  // Guard so background refresh only runs after we've mounted once.
  const bootedRef = useRef(false);

  // --- Cold-start session restore ---
  useEffect(() => {
    (async () => {
      try {
        const t = await getToken();
        if (!t) {
          setLoading(false);
          bootedRef.current = true;
          return;
        }
        // 1) Restore INSTANTLY from disk cache — no waiting on the server.
        //    The token itself is a signed JWT (30-day expiry) and the /me call
        //    happens in the background to refresh the profile / credits.
        const cached = await storage.getItem<string>(USER_CACHE_KEY, "");
        if (cached) {
          try { setUser(JSON.parse(cached) as User); } catch { /* ignore parse error */ }
        }
        setTok(t);
        setLoading(false);
        bootedRef.current = true;

        // 2) Background validate + refresh. Only clear the session on a real
        //    auth failure (401/403). Transient network errors, 5xx, offline
        //    launches, etc. must NEVER log the user out.
        try {
          const me = await api<User>("/api/auth/me");
          setUser(me);
          setLastCheckedAt(new Date());
          await storage.setItem(USER_CACHE_KEY, JSON.stringify(me));
        } catch (e: any) {
          const s = e?.status ?? -1;
          if (s === 401 || s === 403) {
            await clearToken();
            await storage.removeItem(USER_CACHE_KEY);
            setUser(null);
            setTok(null);
          }
          // Any other error: keep the cached session, just log to console.
          console.warn("[auth] background /me failed", { status: s });
        }
      } catch {
        // Corrupted secure storage or platform issue — start fresh but do NOT
        // wipe the token if we can help it.
        setLoading(false);
        bootedRef.current = true;
      }
    })();
  }, []);

  // Re-validate the session when the app comes back to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state: AppStateStatus) => {
      if (state !== "active" || !bootedRef.current || !token) return;
      (async () => {
        try {
          const me = await api<User>("/api/auth/me");
          setUser(me);
          setLastCheckedAt(new Date());
          await storage.setItem(USER_CACHE_KEY, JSON.stringify(me));
        } catch (e: any) {
          const s = e?.status ?? -1;
          if (s === 401 || s === 403) {
            await clearToken();
            await storage.removeItem(USER_CACHE_KEY);
            setUser(null);
            setTok(null);
          }
        }
      })();
    });
    return () => sub.remove();
  }, [token]);

  const login = async (email: string, password: string) => {
    const res = await api<{ access_token: string; user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    await setToken(res.access_token);
    await storage.setItem(USER_CACHE_KEY, JSON.stringify(res.user));
    setTok(res.access_token);
    setUser(res.user);
    setLastCheckedAt(new Date());
  };

  const register = async (email: string, password: string, name?: string) => {
    const res = await api<{ access_token: string; user: User }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    });
    await setToken(res.access_token);
    await storage.setItem(USER_CACHE_KEY, JSON.stringify(res.user));
    setTok(res.access_token);
    setUser(res.user);
    setLastCheckedAt(new Date());
  };

  const logout = async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* ignore — we still clear locally */
    }
    await clearToken();
    await storage.removeItem(USER_CACHE_KEY);
    setUser(null);
    setTok(null);
    setLastCheckedAt(null);
  };

  const refreshUser = useCallback(async () => {
    try {
      const me = await api<User>("/api/auth/me");
      setUser(me);
      setLastCheckedAt(new Date());
      await storage.setItem(USER_CACHE_KEY, JSON.stringify(me));
    } catch {
      /* ignore — never log the user out from a background refresh */
    }
  }, []);

  return <AuthCtx.Provider value={{ user, token, loading, lastCheckedAt, login, register, logout, refreshUser }}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
