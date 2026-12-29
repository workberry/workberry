/** Where the API lives. Set EXPO_PUBLIC_API_URL for a device or a deployed server. */
import { Platform } from 'react-native';

const fallback = Platform.select({
  // The Android emulator reaches the host machine at 10.0.2.2; iOS simulators share localhost.
  android: 'http://10.0.2.2:3000',
  default: 'http://localhost:3000',
});

export const API_ORIGIN = (process.env.EXPO_PUBLIC_API_URL ?? fallback).replace(/\/+$/, '');
export const API_BASE_URL = `${API_ORIGIN}/api/v1`;
/** The web app, for the flows the phone hands off (team creation). */
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? 'http://localhost:5180').replace(/\/+$/, '');
/** Must match MOBILE_SCHEME on the API and `scheme` in app.json. */
export const APP_SCHEME = 'workberry';
