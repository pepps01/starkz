import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { createApiClient } from './api-client';

/**
 * Exchange API base URL. Set EXPO_PUBLIC_STARZ_API_URL to override. Otherwise, in
 * development, use port 8080 on the machine running the Expo dev server — the same
 * host the phone already reaches Metro on — so a physical device on the LAN works.
 */
function resolveApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_STARZ_API_URL;
  if (fromEnv) return fromEnv;
  if (Platform.OS === 'web' && typeof window !== 'undefined') return `${window.location.protocol}//${window.location.hostname}:8080/api/v1`;
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  if (host) return `http://${host}:8080/api/v1`;
  return Platform.OS === 'android' ? 'http://10.0.2.2:8080/api/v1' : 'http://localhost:8080/api/v1';
}

export const API_URL = resolveApiUrl();
export const api = createApiClient(API_URL);
