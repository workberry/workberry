/** Work times: the windows of the usual day, or of today only. */
import Ionicons from '@expo/vector-icons/Ionicons';
import type { Workday } from '@workberry/api-client';
import { isValidTime, toMinutes, typeTime } from '@workberry/core/time';
import { EXAMPLE_WINDOWS, WORKDAY, checkWindows, describeWindows, nextWindow, sortWindows, type WorkWindow } from '@workberry/core/workday';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { errorMessage, useSetTodayWindows, useSetUsualDay, useWorkday } from '../src/api';
import { RemindersOff } from '../src/components/WorkdayCard';
import { Button, Card, Chip, ErrorBox, LoadError, Loading, Muted, Row, Screen } from '../src/components/ui';
import { schedulePunches } from '../src/punchReminders';
import { colors, fmtMinutes, radius, space } from '../src/theme';

type Scope = 'usual' | 'today';

export default function WorkTimes() {
  const query = useWorkday();
  if (query.error && !query.data) {
    return (
      <Screen>
        <LoadError query={query} what="your work times" />
      </Screen>
    );
  }
  if (!query.data) return <Screen scroll={false}><Loading /></Screen>;
  return <Form workday={query.data} />;
}

function Form({ workday }: { workday: Workday }) {
  const isSet = workday.usual.length > 0;
  const [scope, setScope] = useState<Scope>(isSet && (workday.own || workday.half || workday.off) ? 'today' : 'usual');
  const start = (which: Scope) => (which === 'today' && workday.windows.length ? workday.windows : isSet ? workday.usual : EXAMPLE_WINDOWS);
  const ids = useRef(0);
  const rowsOf = (windows: readonly WorkWindow[]) => windows.map((w) => ({ ...w, id: (ids.current += 1) }));
  const [rows, setRows] = useState(() => rowsOf(start(scope)));
  const [notify, setNotify] = useState(workday.notify);
  const saveUsual = useSetUsualDay();
  const saveToday = useSetTodayWindows();
  const busy = saveUsual.isPending || saveToday.isPending;
  const error = saveUsual.error ?? saveToday.error;

  const check = checkWindows(rows);
  const words = describeWindows(rows);
  /** A single day may be short or long; the usual one is 8 hours within 9. */
  const canSave = scope === 'today' ? check.usable : check.complete;
  const back = { onSuccess: () => router.back() };

  const pick = (which: Scope) => {
    setScope(which);
    setRows(rowsOf(start(which)));
    saveUsual.reset();
    saveToday.reset();
  };
  const change = (id: number, patch: Partial<WorkWindow>) => setRows((all) => all.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const save = () => (scope === 'usual' ? saveUsual.mutate({ windows: sortWindows(rows), notify }, back) : saveToday.mutate(sortWindows(rows), back));
  const stop = () =>
    Alert.alert('Stop using work times?', 'Workberry forgets your windows and stops telling you when to check in and out.', [
      { text: 'Keep them', style: 'cancel' },
      { text: 'Stop', style: 'destructive', onPress: () => saveUsual.mutate({ windows: [], notify: false }, back) },
    ]);

  return (
    <Screen>
      {isSet ? (
        <Row>
          <Chip fill text="Every working day" on={scope === 'usual'} onPress={() => pick('usual')} />
          <Chip fill text="Only today" on={scope === 'today'} onPress={() => pick('today')} />
        </Row>
      ) : null}

      <Card>
        <Row style={styles.head}>
          <Text style={styles.label}>Check in</Text>
          <Text style={styles.label}>Check out</Text>
        </Row>
        {rows.map((row, i) => {
          const problem = check.problems[i];
          const length = isValidTime(row.start) && isValidTime(row.end) && row.end > row.start ? fmtMinutes(toMinutes(row.end) - toMinutes(row.start)) : '';
          return (
            <View key={row.id} style={styles.row}>
              <Row>
                <Time label={`Check in ${i + 1}`} value={row.start} wrong={Boolean(problem)} onChange={(time) => change(row.id, { start: time })} />
                <Time label={`Check out ${i + 1}`} value={row.end} wrong={Boolean(problem)} onChange={(time) => change(row.id, { end: time })} />
                <Text style={styles.length}>{length}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove window ${i + 1}`} disabled={rows.length === 1} hitSlop={8} onPress={() => setRows((all) => all.filter((r) => r.id !== row.id))} style={({ pressed }) => [styles.remove, (pressed || rows.length === 1) && { opacity: 0.35 }]}>
                  <Ionicons name="close" size={20} color={colors.muted} />
                </Pressable>
              </Row>
              {problem ? <Text style={styles.problem}>{problem}</Text> : null}
            </View>
          );
        })}
        {rows.length < WORKDAY.maxWindows ? <Button title="Add a window" kind="secondary" onPress={() => setRows((all) => [...all, ...rowsOf([nextWindow(all)])])} style={{ marginTop: space.md }} /> : null}
      </Card>

      <Card style={words === null ? { backgroundColor: colors.goodBg, borderColor: colors.good } : !canSave ? { backgroundColor: colors.warningBg, borderColor: colors.warning } : null}>
        <Text style={styles.total}>
          {fmtMinutes(check.workMinutes)} of work, {fmtMinutes(check.spanMinutes)} from first to last
        </Text>
        {words !== null && check.problems.every((p) => p === null) ? <Text style={styles.total}>{words}</Text> : null}
      </Card>

      {scope === 'usual' ? (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ flex: 1, fontSize: 15, color: colors.text }}>Tell me at each check-in and check-out</Text>
            <Switch accessibilityLabel="Tell me at each check-in and check-out" value={notify} onValueChange={setNotify} trackColor={{ true: colors.primary }} />
          </Row>
          {notify ? <RemindersOff onAllowed={() => void schedulePunches(workday.reminders)} /> : null}
          <Muted style={{ marginTop: space.sm } as never}>Times are in {workday.timeZone.replace(/_/g, ' ')}.</Muted>
        </Card>
      ) : null}

      {error ? <ErrorBox message={errorMessage(error)} /> : null}
      <Button title="Save" onPress={save} loading={busy} disabled={!canSave} />
      {scope === 'today' && workday.own ? <Button title="Back to the usual times" kind="ghost" onPress={() => saveToday.mutate(null, back)} disabled={busy} /> : null}
      {scope === 'usual' && isSet ? <Button title="Stop using work times" kind="ghost" onPress={stop} disabled={busy} /> : null}
    </Screen>
  );
}

function Time({ label, value, wrong, onChange }: { label: string; value: string; wrong: boolean; onChange: (time: string) => void }) {
  return (
    <TextInput
      value={value}
      onChangeText={(text) => onChange(typeTime(text))}
      accessibilityLabel={label}
      keyboardType="number-pad"
      maxLength={5}
      selectTextOnFocus
      placeholder="09:00"
      placeholderTextColor={colors.faint}
      style={[styles.time, wrong && { borderColor: colors.critical }]}
    />
  );
}

const styles = StyleSheet.create({
  head: { marginBottom: space.xs },
  label: { width: 88, fontSize: 13, fontWeight: '500', color: colors.muted },
  row: { paddingVertical: space.xs },
  time: { width: 88, minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  length: { flex: 1, textAlign: 'right', fontSize: 15, color: colors.muted, fontVariant: ['tabular-nums'] },
  remove: { width: 32, height: 44, alignItems: 'center', justifyContent: 'center' },
  problem: { fontSize: 13, color: colors.critical, marginTop: 2 },
  total: { fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
});
