import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, Tabs } from 'expo-router';
import { isUnauthenticated, useMe, useSummary } from '../../src/api';
import { useAuth } from '../../src/auth';
import { usePeriod } from '../../src/period';
import { colors } from '../../src/theme';

/** The navigator hands icon colors over as a generic ColorValue; the icon font wants a string. */
const tint = (color: unknown): string => (typeof color === 'string' ? color : colors.muted);

export default function TabsLayout() {
  const auth = useAuth();
  const me = useMe(auth.ready && auth.signedIn);
  const hasProject = Boolean(auth.phone?.direct ?? me.data?.teamId);
  const period = usePeriod(hasProject);
  const summary = useSummary(hasProject);
  if (!auth.ready) return null;
  if (!auth.signedIn || isUnauthenticated(me.error) || isUnauthenticated(summary.error)) return <Redirect href="/sign-in" />;
  if (auth.phone && !auth.phone.direct) return <Redirect href="/project" />;
  if (me.data && !me.data.teamId) return <Redirect href="/welcome" />;
  return (
    <Tabs
      screenOptions={{
        headerShadowVisible: false,
        headerStyle: { backgroundColor: colors.bg },
        headerTitleStyle: { color: colors.text },
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        sceneStyle: { backgroundColor: colors.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Today', headerShown: false, tabBarIcon: ({ color, size }) => <Ionicons name="today-outline" color={tint(color)} size={size} /> }} />
      <Tabs.Screen name="sprint" options={{ title: `My ${period}`, tabBarIcon: ({ color, size }) => <Ionicons name="list-outline" color={tint(color)} size={size} /> }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings', tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" color={tint(color)} size={size} /> }} />
    </Tabs>
  );
}
