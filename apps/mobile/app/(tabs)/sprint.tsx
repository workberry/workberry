/** My sprint, or my week for a team without sprints: the tickets assigned to you; tap one to log against it. */
import { router } from 'expo-router';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { needsTeam, useMySprint } from '../../src/api';
import { LoadError, Loading, Muted, Screen } from '../../src/components/ui';
import { usePull } from '../../src/hooks';
import { usePeriod } from '../../src/period';
import { colors, fmtSeconds, radius, space } from '../../src/theme';

function categoryColor(category: string | null): string {
  if (category === 'done') return colors.good;
  if (category === 'indeterminate') return colors.primary;
  return colors.muted;
}

export default function Sprint() {
  const issues = useMySprint();
  const period = usePeriod();
  const pull = usePull(() => issues.refetch());
  if (issues.isPending) return <Screen scroll={false}><Loading /></Screen>;
  if (!issues.data || needsTeam(issues.error)) {
    return (
      <Screen>
        <LoadError query={issues} what="your tickets" />
      </Screen>
    );
  }
  const { sprint, issues: list } = issues.data;
  return (
    <Screen scroll={false} style={{ padding: 0 }}>
      <FlatList
        data={list}
        keyExtractor={(i) => i.id}
        {...pull}
        contentContainerStyle={{ padding: space.lg, gap: space.sm }}
        ListHeaderComponent={
          <View style={{ marginBottom: space.sm, gap: space.sm }}>
            <LoadError query={issues} what="your tickets" />
            <Text style={styles.sprint}>{sprint ? `${sprint.name}${sprint.state === 'closed' ? ', ended' : ''}` : 'No active sprint'}</Text>
            <Muted numberOfLines={3}>
              {list.length} ticket{list.length === 1 ? '' : 's'} assigned to you{sprint?.goal ? ` · ${sprint.goal}` : ''}
            </Muted>
          </View>
        }
        ListEmptyComponent={<Muted>Nothing assigned to you this {period}.</Muted>}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push({ pathname: '/log', params: { key: item.key, summary: item.summary } })}
            style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel={`Log work on ${item.key}`}
          >
            <View style={styles.itemHead}>
              <Text style={styles.key}>{item.key}</Text>
              <Text style={[styles.status, { color: categoryColor(item.statusCategory) }]}>{item.status ?? '—'}</Text>
            </View>
            <Text style={styles.summary} numberOfLines={2}>
              {item.summary}
            </Text>
            <Muted>
              {item.type ?? 'Issue'}
              {item.myLoggedSeconds !== undefined ? ` · you logged ${fmtSeconds(item.myLoggedSeconds)}` : ''}
              {item.loggedInSprintSeconds !== undefined ? ` · ${fmtSeconds(item.loggedInSprintSeconds)} in ${period}` : ''}
            </Muted>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  sprint: { fontSize: 20, fontWeight: '600', color: colors.text },
  item: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: space.md, gap: 4 },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  key: { fontSize: 13, fontWeight: '600', color: colors.primary },
  status: { fontSize: 12, fontWeight: '600' },
  summary: { fontSize: 15, color: colors.text },
});
