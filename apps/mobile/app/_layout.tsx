import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { AuthProvider } from '../src/auth';
import { PunchReminders } from '../src/components/PunchReminders';
import { CancelButton } from '../src/components/ui';
import { Notice } from '../src/notice';
import { colors } from '../src/theme';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

/** A form over the page, with a way out in its header. */
const sheet = { presentation: 'modal', headerLeft: () => <CancelButton /> } as const;

export default function RootLayout() {
  // Coming back to the app counts as focusing a browser window: old data is read again.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (state) => focusManager.setFocused(state === 'active'));
    return () => listener.remove();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <StatusBar style="dark" />
        <PunchReminders />
        <Stack screenOptions={{ headerShadowVisible: false, headerBackButtonDisplayMode: 'minimal', headerStyle: { backgroundColor: colors.bg }, headerTintColor: colors.text, contentStyle: { backgroundColor: colors.bg } }}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
          <Stack.Screen name="server" options={{ title: '' }} />
          <Stack.Screen name="project" options={{ title: '' }} />
          <Stack.Screen name="auth" options={{ headerShown: false }} />
          <Stack.Screen name="welcome" options={{ title: 'Your team' }} />
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="log" options={{ ...sheet, title: 'Log work' }} />
          <Stack.Screen name="day/[date]" options={{ title: '', headerBackTitle: 'Today', headerBackButtonDisplayMode: 'default', headerTintColor: colors.primary }} />
          <Stack.Screen name="check" options={{ ...sheet, title: 'Check and log' }} />
          <Stack.Screen name="entry" options={{ ...sheet, title: 'Edit entry' }} />
          <Stack.Screen name="time-off" options={{ ...sheet, title: 'Mark time off' }} />
          <Stack.Screen name="work-times" options={{ ...sheet, title: 'Work times' }} />
        </Stack>
        <Notice />
      </AuthProvider>
    </QueryClientProvider>
  );
}
