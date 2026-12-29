/** The handful of building blocks every screen uses. */
import Ionicons from '@expo/vector-icons/Ionicons';
import type { UseQueryResult } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode, Ref } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewInstance, type StyleProp, type TextInputInstance, type TextInputProps, type ViewStyle } from 'react-native';
import { SafeAreaView, type Edge } from 'react-native-safe-area-context';
import { errorMessage, isUnreachable, needsTeam, otherEnd } from '../api';
import { colors, radius, space } from '../theme';

const SIDES: readonly Edge[] = ['left', 'right'];
/** For a screen without a header above it or tabs below it. */
export const ALL_EDGES: readonly Edge[] = ['top', 'left', 'right', 'bottom'];

export function Screen({ children, scroll = true, style, scroller, edges = SIDES }: { children: ReactNode; scroll?: boolean; style?: StyleProp<ViewStyle>; scroller?: Ref<ScrollViewInstance>; edges?: readonly Edge[] }) {
  const content = scroll ? (
    // The field being typed in stays above the keyboard; dragging the page puts the keyboard away.
    <ScrollView ref={scroller} contentContainerStyle={[styles.content, style]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets>
      {children}
    </ScrollView>
  ) : (
    <View style={[styles.content, { flex: 1 }, style]}>{children}</View>
  );
  return <SafeAreaView style={styles.screen} edges={edges}>{content}</SafeAreaView>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Subtitle({ children }: { children: ReactNode }) {
  return <Text style={styles.subtitle}>{children}</Text>;
}

export function Muted({ children, style, numberOfLines }: { children: ReactNode; style?: StyleProp<ViewStyle>; numberOfLines?: number }) {
  return (
    <Text style={[styles.muted, style as never]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'soft' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={inactive}
      style={({ pressed }) => [styles.button, styles[`button_${kind}`], pressed && { opacity: 0.8 }, inactive && { opacity: 0.5 }, style]}
    >
      {loading ? (
        <ActivityIndicator color={kind === 'primary' ? colors.primaryText : colors.primary} />
      ) : (
        <Text style={[styles.buttonText, kind === 'primary' ? { color: colors.primaryText } : kind === 'soft' ? { color: colors.primaryDark } : kind === 'danger' ? { color: colors.danger } : { color: colors.text }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string; ref?: Ref<TextInputInstance> } & TextInputProps) {
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput accessibilityLabel={label} placeholderTextColor={colors.faint} {...input} style={[styles.input, input.style]} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** One choice out of a few; `fill` shares a row evenly between them. */
export function Chip({ text, on, onPress, fill, label }: { text: string; on: boolean; onPress: () => void; fill?: boolean; label?: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label ?? text}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, fill && styles.chipFill, on && styles.chipOn, pressed && { opacity: 0.7 }]}
    >
      <Text numberOfLines={1} style={[styles.chipText, on && { color: colors.primaryText }]}>
        {text}
      </Text>
    </Pressable>
  );
}

/** The way out of a sheet: always in the header, so the keyboard cannot cover it. */
export function CancelButton() {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={10} style={({ pressed }) => [styles.cancel, pressed && { opacity: 0.6 }]}>
      <Text style={styles.cancelText}>Cancel</Text>
    </Pressable>
  );
}

/** The small heading above a group of controls. */
export function Label({ children }: { children: ReactNode }) {
  return <Text style={[styles.label, { marginBottom: space.sm }]}>{children}</Text>;
}

export function Pill({ text, fg, bg }: { text: string; fg: string; bg: string }) {
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <Text style={[styles.pillText, { color: fg }]}>{text}</Text>
    </View>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <View style={styles.error} accessibilityRole="alert">
      <Text style={{ color: colors.critical, fontSize: 14 }}>{message}</Text>
    </View>
  );
}

/** Text to tap, for what is not the main thing on a page. */
export function Link({ text, onPress, style }: { text: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable accessibilityRole="link" onPress={onPress} hitSlop={10} style={({ pressed }) => [{ alignSelf: 'flex-start' }, pressed && { opacity: 0.6 }, style]}>
      <Text style={styles.link}>{text}</Text>
    </Pressable>
  );
}

export function Round({ name, label, onPress, disabled = false, size = 48 }: { name: 'add' | 'remove'; label: string; onPress: () => void; disabled?: boolean; size?: number }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} hitSlop={6} style={({ pressed }) => [styles.round, { width: size, height: size }, disabled && { opacity: 0.35 }, pressed && { opacity: 0.6 }]}>
      <Ionicons name={name} size={24} color={colors.primary} />
    </Pressable>
  );
}

/** What a screen needs from a query to say that it failed. */
export type Loadable = Pick<UseQueryResult, 'data' | 'error' | 'isFetching' | 'refetch'>;

/**
 * Says what could not be loaded and offers another try; renders nothing when all is well. Over
 * something loaded earlier it is only a slim note that it may be old, so nobody loses their place.
 */
export function LoadError({ query, what }: { query: Loadable; what: string }) {
  if (!query.error) return null;
  const retry = () => void query.refetch();
  if (query.data !== undefined && !needsTeam(query.error)) {
    return (
      <View style={[styles.error, styles.old]} accessibilityRole="alert">
        <Text style={{ flex: 1, color: colors.text, fontSize: 14 }}>
          {isUnreachable(query.error) ? `${otherEnd()} could not be reached. This may be out of date.` : `Could not refresh ${what}. ${errorMessage(query.error)}`}
        </Text>
        <Pressable accessibilityRole="button" onPress={retry} disabled={query.isFetching} hitSlop={12} style={({ pressed }) => (pressed || query.isFetching) && { opacity: 0.5 }}>
          <Text style={{ color: colors.primary, fontSize: 14, fontWeight: '600' }}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.error} accessibilityRole="alert">
      <Text style={{ color: colors.critical, fontSize: 14 }}>{needsTeam(query.error) ? 'You are not in a team yet.' : `Could not load ${what}. ${errorMessage(query.error)}`}</Text>
      <Button title="Try again" kind="secondary" onPress={retry} loading={query.isFetching} style={{ marginTop: space.sm }} />
    </View>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string | undefined }) {
  return (
    <View style={{ padding: space.xl, alignItems: 'center', gap: space.sm }}>
      <ActivityIndicator color={colors.primary} />
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

export function Row({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.row, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.lg },
  title: { fontSize: 24, fontWeight: '600', color: colors.text, letterSpacing: -0.3 },
  subtitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  muted: { fontSize: 14, color: colors.muted },
  button: { minHeight: 44, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
  button_primary: { backgroundColor: colors.primary },
  button_soft: { backgroundColor: colors.primaryBg },
  button_secondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  button_ghost: { backgroundColor: 'transparent' },
  button_danger: { backgroundColor: colors.criticalBg },
  buttonText: { fontSize: 15, fontWeight: '600' },
  label: { fontSize: 12, fontWeight: '600', color: colors.muted, marginBottom: 4, textTransform: 'uppercase', letterSpacing: 0.4 },
  fieldLabel: { fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 44, fontSize: 16, color: colors.text, backgroundColor: colors.card },
  hint: { fontSize: 12, color: colors.faint, marginTop: 4 },
  chip: { minHeight: 40, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: colors.chipBg },
  chipFill: { flex: 1, paddingHorizontal: 4 },
  chipOn: { backgroundColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  cancel: { minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 },
  cancelText: { fontSize: 16, fontWeight: '500', color: colors.primary },
  link: { fontSize: 15, fontWeight: '600', color: colors.primary },
  round: { borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryBg },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontWeight: '600' },
  error: { backgroundColor: colors.criticalBg, borderRadius: radius.md, padding: space.md },
  old: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.warningBg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
});
