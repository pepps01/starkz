import * as SecureStore from 'expo-secure-store';
import * as SystemUI from 'expo-system-ui';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, useColorScheme } from 'react-native';

import { dark, light, type Palette } from '@/constants/theme';

export type ThemePreference = 'system' | 'light' | 'dark';
export type Scheme = 'light' | 'dark';

const KEY = 'starz.theme';

const storage = {
  async get(): Promise<string | null> {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null;
    return SecureStore.getItemAsync(KEY);
  },
  async set(v: ThemePreference): Promise<void> {
    if (Platform.OS === 'web') {
      if (v === 'system') globalThis.localStorage?.removeItem(KEY);
      else globalThis.localStorage?.setItem(KEY, v);
      return;
    }
    if (v === 'system') await SecureStore.deleteItemAsync(KEY);
    else await SecureStore.setItemAsync(KEY, v);
  },
};

interface ThemeValue {
  /** Active palette. */
  C: Palette;
  scheme: Scheme;
  preference: ThemePreference;
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeValue>({ C: light, scheme: 'light', preference: 'system', setPreference: () => {} });

/** Holds the light/dark/system preference. Renders nothing until the saved preference is read, so there is no flash. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [preference, setPref] = useState<ThemePreference | null>(null);

  useEffect(() => {
    storage
      .get()
      .then((v) => setPref(v === 'light' || v === 'dark' ? v : 'system'))
      .catch(() => setPref('system'));
  }, []);

  const setPreference = useCallback((p: ThemePreference) => {
    setPref(p);
    storage.set(p).catch(() => undefined);
  }, []);

  const scheme: Scheme = preference === 'light' || preference === 'dark' ? preference : system === 'dark' ? 'dark' : 'light';
  const C = scheme === 'dark' ? dark : light;

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(C.canvas).catch(() => undefined);
  }, [C]);

  const value = useMemo(() => ({ C, scheme, preference: preference ?? 'system', setPreference }), [C, scheme, preference, setPreference]);
  if (preference === null) return null;
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeValue {
  return useContext(ThemeContext);
}

/**
 * Themed StyleSheet: `const useStyles = makeStyles((C) => ({ ... }))`, then
 * `const styles = useStyles()` inside the component. One sheet per palette, cached.
 */
type Styles = Parameters<typeof StyleSheet.create>[0];

export function makeStyles<T extends Styles>(factory: (C: Palette) => T): () => Readonly<T> {
  const cache = new Map<Palette, Readonly<T>>();
  return function useStyles() {
    const { C } = useTheme();
    let sheet = cache.get(C);
    if (!sheet) {
      sheet = StyleSheet.create(factory(C));
      cache.set(C, sheet);
    }
    return sheet;
  };
}
