import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { api } from './api';
import { isApiError } from './api-client';
import type { ApiSession, ApiUser } from './api-types';

/**
 * Signed-in session: the API bearer token and user. Stored in the iOS Keychain /
 * Android Keystore via expo-secure-store (localStorage on web).
 */

interface Stored {
  token: string;
  user: ApiUser;
  expiresAt: string;
}

const KEY = 'starz.session';

const storage = {
  async get(): Promise<string | null> {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null;
    return SecureStore.getItemAsync(KEY);
  },
  async set(v: string | null): Promise<void> {
    if (Platform.OS === 'web') {
      if (v) globalThis.localStorage?.setItem(KEY, v);
      else globalThis.localStorage?.removeItem(KEY);
      return;
    }
    if (v) await SecureStore.setItemAsync(KEY, v);
    else await SecureStore.deleteItemAsync(KEY);
  },
};

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

interface SessionValue {
  status: SessionStatus;
  user: ApiUser | null;
  token: string | null;
  signIn: (session: ApiSession) => Promise<void>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
  /** Bumped after anything that changes balances, orders or positions. */
  version: number;
  bump: () => void;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [stored, setStored] = useState<Stored | null | undefined>(undefined);
  const [version, setVersion] = useState(0);

  const save = useCallback(async (v: Stored | null) => {
    setStored(v);
    await storage.set(v ? JSON.stringify(v) : null).catch(() => undefined);
  }, []);

  // Load the saved session once, then re-validate it with the exchange.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let s: Stored | null = null;
      try {
        const raw = await storage.get();
        const parsed = raw ? (JSON.parse(raw) as Stored) : null;
        s = parsed && parsed.token && Date.parse(parsed.expiresAt) > Date.now() ? parsed : null;
      } catch {
        s = null;
      }
      if (cancelled) return;
      setStored(s);
      if (!s) return;
      try {
        const user = await api.me(s.token);
        if (!cancelled) await save({ ...s, user });
      } catch (e) {
        if (!cancelled && isApiError(e) && (e.status === 401 || e.status === 403)) await save(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [save]);

  const token = stored?.token ?? null;

  const refreshUser = useCallback(async () => {
    if (!stored) return;
    try {
      const user = await api.me(stored.token);
      await save({ ...stored, user });
    } catch (e) {
      if (isApiError(e) && (e.status === 401 || e.status === 403)) await save(null);
    }
  }, [stored, save]);

  const value = useMemo<SessionValue>(
    () => ({
      status: stored === undefined ? 'loading' : stored ? 'signedIn' : 'signedOut',
      user: stored?.user ?? null,
      token,
      signIn: (s) => save({ token: s.token, user: s.user, expiresAt: s.expiresAt }),
      signOut: async () => {
        const t = token;
        await save(null);
        if (t) await api.logout(t).catch(() => undefined);
      },
      refreshUser,
      version,
      bump: () => setVersion((v) => v + 1),
    }),
    [stored, token, save, refreshUser, version],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession must be used inside <SessionProvider>');
  return v;
}
