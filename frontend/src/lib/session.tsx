"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { api } from "./api";
import { isApiError } from "./api-client";
import type { ApiSession, ApiUser } from "./api-types";

/**
 * Browser session: the API bearer token and user, kept in localStorage so a reload
 * stays signed in. The backend authenticates with the bearer header only (no cookies),
 * so all signed-in data is fetched from the browser.
 */

interface Stored {
  token: string;
  user: ApiUser;
  expiresAt: string;
}

const KEY = "starz.session";
const listeners = new Set<() => void>();
let cached: Stored | null | undefined; // undefined = not read yet

function read(): Stored | null {
  if (cached === undefined) {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Stored | null;
      cached = v && v.token && Date.parse(v.expiresAt) > Date.now() ? v : null;
    } catch {
      cached = null;
    }
  }
  return cached;
}

function write(v: Stored | null) {
  cached = v;
  try {
    if (v) localStorage.setItem(KEY, JSON.stringify(v));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked (private mode): the session lasts for this page only.
  }
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cached = undefined; // signed in or out in another tab
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export type SessionStatus = "loading" | "signedOut" | "signedIn";

interface SessionValue {
  status: SessionStatus;
  user: ApiUser | null;
  token: string | null;
  signIn: (session: ApiSession) => void;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
  /** Bumped after anything that changes balances, orders or positions. */
  version: number;
  bump: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const stored = useSyncExternalStore(subscribe, read, () => undefined);
  const [version, setVersion] = useState(0);
  const token = stored?.token ?? null;

  const refreshUser = useCallback(async () => {
    const s = read();
    if (!s) return;
    try {
      const user = await api.me(s.token);
      if (read()?.token === s.token) write({ ...s, user });
    } catch (e) {
      if (isApiError(e) && (e.status === 401 || e.status === 403)) write(null); // expired, revoked or suspended
    }
  }, []);

  // Re-validate the stored session once per token.
  useEffect(() => {
    if (token) void refreshUser();
  }, [token, refreshUser]);

  const value = useMemo<SessionValue>(
    () => ({
      status: stored === undefined ? "loading" : stored ? "signedIn" : "signedOut",
      user: stored?.user ?? null,
      token,
      signIn: (s) => write({ token: s.token, user: s.user, expiresAt: s.expiresAt }),
      signOut: async () => {
        const t = read()?.token;
        write(null);
        if (t) await api.logout(t).catch(() => undefined);
      },
      refreshUser,
      version,
      bump: () => setVersion((v) => v + 1),
    }),
    [stored, token, refreshUser, version],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession must be used inside <SessionProvider>");
  return v;
}
