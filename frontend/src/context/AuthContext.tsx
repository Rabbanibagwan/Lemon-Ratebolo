import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { storage } from "@/src/utils/storage";
import { dashboardCacheKey } from "@/src/utils/dashboard-data";
import { cachedSessionMatchesToken, isTokenExpired, readTokenClaims } from "@/src/utils/session-guard";
import { api, ApiError, AUTH_API_TIMEOUT_MS, AUTH_SHOP_KEY, AUTH_TOKEN_KEY, Session } from "@/src/api";

type AuthState = {
  loading: boolean;
  session: Session | null;
  login: (username: string, password: string) => Promise<void>;
  signup: (shop_name: string, username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const Ctx = createContext<AuthState | null>(null);

type TokenRes = {
  access_token: string; id?: string; shop_id: string; shop_name: string; username: string;
  role: "owner" | "counter"; display_name: string;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<Session | null>(null);
  /** Bumped on login/logout so a background restore cannot overwrite a newer auth state. */
  const authGen = useRef(0);

  useEffect(() => {
    const gen = authGen.current;
    const clearStored = async (shopId?: string) => {
      await storage.secureRemove(AUTH_TOKEN_KEY);
      await storage.removeItem(AUTH_SHOP_KEY);
      if (shopId) await storage.removeItem(dashboardCacheKey(shopId));
    };
    (async () => {
      const token = await storage.secureGet<string>(AUTH_TOKEN_KEY, "");
      const cached = await storage.getItem<string>(AUTH_SHOP_KEY, "");
      if (!token || !cached) {
        setLoading(false);
        return;
      }
      const claims = readTokenClaims(token);
      if (!claims || isTokenExpired(claims)) {
        await clearStored(claims?.shop_id);
        setLoading(false);
        return;
      }
      let cached_session: Session | null = null;
      try {
        cached_session = JSON.parse(cached) as Session;
      } catch {
        cached_session = null;
      }
      const trusted = cachedSessionMatchesToken(cached_session, claims);
      if (trusted) {
        setSession(cached_session);
        // Unblock the dashboard immediately from the cached shop session.
        setLoading(false);
      }
      try {
        const fresh = await api.get<Session>("/auth/me");
        if (gen !== authGen.current) return;
        setSession(fresh);
        await storage.setItem(AUTH_SHOP_KEY, JSON.stringify(fresh));
      } catch (e) {
        if (gen !== authGen.current) return;
        const err = e as ApiError | undefined;
        // Only invalidate the session on explicit auth rejection (401/403).
        // Network errors and timeouts (Render cold start) keep the cached session.
        // Challenge / HTML / unexpected bodies must not wipe a persisted session.
        if (
          (err?.status === 401 || err?.status === 403) &&
          err?.code !== "UNEXPECTED"
        ) {
          await clearStored(claims.shop_id);
          setSession(null);
        }
        // Otherwise keep cached_session — user stays logged in.
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const persist = async (t: TokenRes) => {
    authGen.current += 1;
    await storage.secureSet(AUTH_TOKEN_KEY, t.access_token);
    // Prefer server user id (staff id for counter). Fall back to shop_id for older tokens.
    const s: Session = {
      id: t.id || t.shop_id, shop_id: t.shop_id, shop_name: t.shop_name,
      username: t.username, role: t.role, display_name: t.display_name,
    };
    setSession(s);
    try {
      const fresh = await api.get<Session>("/auth/me");
      setSession(fresh);
      await storage.setItem(AUTH_SHOP_KEY, JSON.stringify(fresh));
    } catch {
      await storage.setItem(AUTH_SHOP_KEY, JSON.stringify(s));
    }
  };

  const login = useCallback(async (username: string, password: string) => {
    const res = await api.post<TokenRes>(
      "/auth/login",
      { username, password },
      { auth: false, timeoutMs: AUTH_API_TIMEOUT_MS },
    );
    await persist(res);
  }, []);

  const signup = useCallback(async (shop_name: string, username: string, password: string) => {
    const res = await api.post<TokenRes>(
      "/auth/signup",
      { shop_name, username, password },
      { auth: false, timeoutMs: AUTH_API_TIMEOUT_MS },
    );
    await persist(res);
  }, []);

  const logout = useCallback(async () => {
    authGen.current += 1;
    const claims = readTokenClaims((await storage.secureGet<string>(AUTH_TOKEN_KEY, "")) || "");
    if (claims) await storage.removeItem(dashboardCacheKey(claims.shop_id));
    await storage.secureRemove(AUTH_TOKEN_KEY);
    await storage.removeItem(AUTH_SHOP_KEY);
    setSession(null);
  }, []);

  const value = useMemo(() => ({ loading, session, login, signup, logout }), [loading, session, login, signup, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}
