/** One line at the bottom that says what was just done, and goes away by itself. */
import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, space } from './theme';

const SHOWN_MS = 4000;
let current: { text: string } | null = null;
const listeners = new Set<() => void>();

function set(next: { text: string } | null): void {
  current = next;
  for (const tell of listeners) tell();
}

export function notify(text: string): void {
  set({ text });
  AccessibilityInfo.announceForAccessibility(text);
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

export function Notice() {
  const notice = useSyncExternalStore(subscribe, () => current);
  const { bottom } = useSafeAreaInsets();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => set(null), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <View pointerEvents="none" style={[styles.box, { bottom: bottom + 124 }]}>
      <Text style={styles.text}>{notice.text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute', left: space.lg, right: space.lg, padding: space.lg, borderRadius: radius.md, backgroundColor: colors.text },
  text: { fontSize: 15, fontWeight: '600', color: colors.primaryText },
});
