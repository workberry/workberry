/** What was logged on a day; a tap opens an entry to change it. */
import Ionicons from '@expo/vector-icons/Ionicons';
import type { DayWorklog } from '@workberry/api-client';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fmtSeconds, space } from '../theme';

export function EntryList({ entries }: { entries: readonly DayWorklog[] }) {
  return entries.map((w) => (
    <Pressable
      key={w.id}
      accessibilityRole="button"
      accessibilityLabel={`${w.issueKey}, ${w.issueSummary}, ${fmtSeconds(w.timeSpentSeconds)} from ${w.startedTime}. Change`}
      onPress={() => router.push({ pathname: '/entry', params: { id: w.id, date: w.startedDate } })}
      style={({ pressed }) => [styles.entry, pressed && { opacity: 0.6 }]}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.key}>{w.issueKey}</Text>
        <Text numberOfLines={1} style={styles.summary}>{w.issueSummary}</Text>
        {w.commentText ? <Text numberOfLines={2} style={styles.small}>{w.commentText}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={styles.time}>{fmtSeconds(w.timeSpentSeconds)}</Text>
        <Text style={styles.small}>from {w.startedTime}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  ));
}

const styles = StyleSheet.create({
  entry: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  key: { fontSize: 13, fontWeight: '700', color: colors.primary },
  summary: { fontSize: 15, color: colors.text },
  small: { fontSize: 13, color: colors.muted, fontVariant: ['tabular-nums'] },
  time: { fontSize: 15, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
});
