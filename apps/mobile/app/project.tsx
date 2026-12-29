/** Which project is yours, and what a working day is. The second step after connecting; later, from Settings. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { findProjects, findSprintBoard, findStatuses, phoneErrorMessage, type PhoneChoices } from '@workberry/core/phone';
import { DEFAULT_START_STATUS } from '@workberry/core/planning';
import { ownTimeZone, WEEKEND_DAYS } from '@workberry/core/time';
import { Redirect, router, Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAuth } from '../src/auth';
import type { PhoneSession } from '../src/direct';
import { ALL_EDGES, Button, Card, Chip, ErrorBox, LoadError, Loading, Muted, Round, Row, Screen, Title } from '../src/components/ui';
import { DEVICE } from '../src/device';
import { usePaused } from '../src/hooks';
import { colors, fmtMinutes, radius, space } from '../src/theme';

const STEP = 30;
const LONGEST = 12 * 60;
/** More than this and looking is quicker than reading. */
const FEW = 8;
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `Mon to Fri`, or the days one by one. */
function workingDays(weekendDays: readonly number[]): string {
  const days = WEEK.filter((day) => !weekendDays.includes(day));
  const at = days.map((day) => WEEK.indexOf(day));
  const inRow = days.length > 2 && at.at(-1)! - at[0]! === days.length - 1;
  return inRow ? `${NAMES[days[0]!]} to ${NAMES[days.at(-1)!]}` : days.map((day) => NAMES[day]).join(', ') || 'None';
}

export default function Project() {
  const { ready, phone } = useAuth();
  if (!ready) return <Screen scroll={false}><Loading /></Screen>;
  if (!phone) return <Redirect href="/sign-in" />;
  return <Form phone={phone} />;
}

function Form({ phone: { connection, jira, direct } }: { phone: PhoneSession }) {
  const { choose } = useAuth();
  const now: PhoneChoices | null = direct?.choices ?? null;
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ key: string; name: string } | null>(now && { key: now.projectKey, name: now.projectName });
  const [minutes, setMinutes] = useState(now?.dailyTargetMinutes ?? 360);
  const [weekendDays, setWeekendDays] = useState<number[]>(now?.weekendDays ?? [...WEEKEND_DAYS]);
  const [pickedStatus, setPickedStatus] = useState<string | null>(null);
  const [open, setOpen] = useState<'days' | 'status' | null>(null);

  const text = usePaused(query).trim();
  const projects = useQuery({ queryKey: ['projects', connection.siteUrl, text], queryFn: () => findProjects(jira, text || undefined), placeholderData: keepPreviousData });
  const all = projects.data ?? [];
  const only = !text && all.length === 1 ? all[0]! : null;
  const project = picked ?? only;
  const statuses = useQuery({ queryKey: ['statuses', connection.siteUrl, project?.key], queryFn: () => findStatuses(jira, project!.key), enabled: project !== null });
  // The status belongs to the project, so another project starts from its own usual one.
  const kept = now && project?.key === now.projectKey ? now.workStatus : null;
  const status = pickedStatus ?? kept ?? statuses.data?.suggested ?? DEFAULT_START_STATUS;

  const start = useMutation({
    mutationFn: async () => {
      if (!project) return;
      await choose({ projectKey: project.key, projectName: project.name, sprintBoardId: await findSprintBoard(jira, project.key), workStatus: status, dailyTargetMinutes: minutes, weekendDays, timeZone: ownTimeZone() });
    },
    onSuccess: () => (now && router.canGoBack() ? router.back() : router.replace('/(tabs)')),
  });

  const pick = (next: { key: string; name: string }) => {
    setPicked(next);
    setPickedStatus(null);
  };
  // The chosen one stays in sight while searching for another.
  const list = project && !all.some((p) => p.key === project.key) ? [project, ...all] : all;
  const noDays = weekendDays.length === 7;

  return (
    <Screen edges={now ? ['left', 'right', 'bottom'] : ALL_EDGES} style={styles.page}>
      <Stack.Screen options={{ headerShown: now !== null }} />
      <View style={{ gap: space.xs }}>
        <Row>
          <Ionicons name="checkmark-circle" size={20} color={colors.good} />
          <Text style={styles.connected}>Connected as {connection.displayName}</Text>
        </Row>
        <Title>Which project is yours?</Title>
      </View>

      {all.length > FEW || query ? <TextInput value={query} onChangeText={setQuery} accessibilityLabel="Find a project" placeholder="Find a project" placeholderTextColor={colors.faint} autoCorrect={false} autoCapitalize="none" clearButtonMode="while-editing" style={styles.search} /> : null}
      <LoadError query={projects} what="your projects" />
      {projects.isPending ? <Loading label="Reading your projects…" /> : null}
      {projects.data && list.length === 0 ? <Muted>{text ? 'No project matches.' : 'You cannot see any project in this Jira.'}</Muted> : null}
      {list.length > 0 ? (
        <Card style={styles.list}>
          {list.map((p, i) => {
            const on = p.key === project?.key;
            return (
              <Pressable key={p.key} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${p.name}, ${p.key}`} onPress={() => pick(p)} style={({ pressed }) => [styles.option, i > 0 && styles.divider, pressed && { opacity: 0.6 }]}>
                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={24} color={on ? colors.primary : colors.faint} />
                <Text style={styles.name} numberOfLines={2}>{p.name}</Text>
                <Text style={styles.key}>{p.key}</Text>
              </Pressable>
            );
          })}
        </Card>
      ) : null}

      <Card style={styles.list}>
        <View style={styles.setting}>
          <Text style={styles.label}>Hours a day</Text>
          <Round name="remove" size={44} label="30 minutes less" onPress={() => setMinutes((m) => m - STEP)} disabled={minutes <= STEP} />
          <Text style={styles.hours}>{fmtMinutes(minutes)}</Text>
          <Round name="add" size={44} label="30 minutes more" onPress={() => setMinutes((m) => m + STEP)} disabled={minutes >= LONGEST} />
        </View>
        <Setting label="Working days" value={workingDays(weekendDays)} open={open === 'days'} onPress={() => setOpen(open === 'days' ? null : 'days')} />
        {open === 'days' ? (
          <View style={styles.chips}>
            {WEEK.map((day) => (
              <Chip key={day} text={NAMES[day]!} on={!weekendDays.includes(day)} onPress={() => setWeekendDays((off) => (off.includes(day) ? off.filter((d) => d !== day) : [...off, day].sort()))} />
            ))}
          </View>
        ) : null}
        <Setting label="Status that means working" value={status} open={open === 'status'} onPress={() => setOpen(open === 'status' ? null : 'status')} />
        {open === 'status' ? (
          <View style={styles.chips}>
            {!project ? <Muted>Pick your project first.</Muted> : null}
            {project && statuses.isPending ? <Muted>Reading the statuses…</Muted> : null}
            {statuses.error ? <LoadError query={statuses} what="the statuses" /> : null}
            {statuses.data?.statuses.map((name) => <Chip key={name} text={name} on={name === status} onPress={() => setPickedStatus(name)} />)}
          </View>
        ) : null}
      </Card>
      <Muted>These stay on this {DEVICE}. You can change them later in Settings.</Muted>
      {start.error ? <ErrorBox message={phoneErrorMessage(start.error)} /> : null}
      <View style={{ flex: 1 }} />
      <Button title={now ? 'Save' : 'Start'} onPress={() => start.mutate()} loading={start.isPending} disabled={!project || noDays || statuses.isPending} />
    </Screen>
  );
}

function Setting({ label, value, open, onPress }: { label: string; value: string; open: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}`} accessibilityState={{ expanded: open }} onPress={onPress} style={({ pressed }) => [styles.setting, styles.divider, pressed && { opacity: 0.6 }]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} numberOfLines={1}>{value}</Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.faint} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, padding: 20 },
  connected: { fontSize: 15, fontWeight: '600', color: colors.good },
  search: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.card, paddingHorizontal: space.md, fontSize: 16, color: colors.text },
  list: { paddingVertical: 0 },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingVertical: space.sm },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  name: { flex: 1, fontSize: 16, color: colors.text },
  key: { fontSize: 13, fontWeight: '700', color: colors.muted },
  setting: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 60 },
  label: { flex: 1, fontSize: 15, color: colors.text },
  hours: { minWidth: 72, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  value: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingBottom: space.md },
});
