import { Lato_300Light, Lato_400Regular, Lato_700Bold, Lato_900Black } from '@expo-google-fonts/lato';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';

import { SessionProvider } from '@/lib/session';
import { ThemeProvider, useTheme } from '@/lib/theme';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [loaded, error] = useFonts({ Lato_300Light, Lato_400Regular, Lato_700Bold, Lato_900Black });

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <SessionProvider>
      <ThemeProvider>
        <Navigator />
      </ThemeProvider>
    </SessionProvider>
  );
}

function Navigator() {
  const { C, scheme } = useTheme();
  const navTheme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: { ...base.colors, background: C.canvas, card: C.surface, text: C.ink, border: C.line, primary: C.brand },
    };
  }, [C, scheme]);

  return (
    <NavigationThemeProvider value={navTheme}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.canvas } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="market/[slug]" options={{ contentStyle: { backgroundColor: C.surface } }} />
        <Stack.Screen
          name="trade"
          options={{
            presentation: 'formSheet',
            sheetAllowedDetents: [0.92],
            sheetGrabberVisible: true,
            sheetCornerRadius: 24,
            contentStyle: { backgroundColor: C.surface },
          }}
        />
        <Stack.Screen name="login" options={{ presentation: 'modal', contentStyle: { backgroundColor: C.surface } }} />
      </Stack>
    </NavigationThemeProvider>
  );
}
