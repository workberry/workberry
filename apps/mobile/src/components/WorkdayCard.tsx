/** Work times on Today: the next punch in one line; a tap shows the windows and the rest. */
import { dayWords, finishWords, punchName, stepPairs } from '@workberry/core/workday';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { errorMessage, useUndoPunch, useWorkday } from '../api';
import { usePunchNow } from '../hooks';
import { askForReminders, reminderPermission, schedulePunches, type ReminderPermission } from '../punchReminders';
import { colors, fmtMinutes, radius, space } from '../theme';
import { Button, Card, ErrorBox, Link, LoadError, Muted, Row, Subtitle } from './ui';

const OFF = { leave: 'You are on leave today', holiday: 'Today is a holiday', weekend: 'It is the weekend' } as const;

export function WorkdayCard() {
  const query = useWorkday();
  const undo = useUndoPunch();
  const { punch, isPending, error } = usePunchNow();
  const [open, setOpen] = useState(false);
  const workday = query.data;
  if (!workday) return <LoadError query={query} what="your work times" />;

  const edit = () => router.push('/work-times');
  const { day } = workday;
  if (!day) {
    const off = workday.off && workday.usual.length > 0;
    return (
      <Card style={styles.line}>
        <View style={{ flex: 1 }}>
          <Subtitle>Work times</Subtitle>
          <Muted>{off ? OFF[workday.off!] : 'Get told when to check in and out'}</Muted>
        </View>
        <Button title={off ? 'Change' : 'Set'} kind="secondary" onPress={edit} style={styles.pill} />
      </Card>
    );
  }

  const words = dayWords(day);
  const finish = finishWords(day);
  const kind = day.working ? 'out' : 'in';
  const last = workday.lastPunch;
  const busy = isPending || undo.isPending;
  const failed = error ?? undo.error;
  if (!open) {
    const next = day.steps.find((s) => s.state === 'planned');
    const line = day.due ? `${punchName(day.due.kind)} was due at ${day.due.time}` : next ? `${punchName(next.kind)} is due at ${next.time}` : words.title;
    return (
      <View style={{ gap: space.sm }}>
        <Card style={[styles.line, day.due ? { borderColor: colors.primary, borderWidth: 1 } : null]}>
          <Pressable accessibilityRole="button" accessibilityLabel={`Work times. ${line}`} accessibilityHint="Shows the whole day" accessibilityState={{ expanded: false }} onPress={() => setOpen(true)} style={({ pressed }) => [{ flex: 1 }, pressed && { opacity: 0.6 }]}>
            <Subtitle>Work times</Subtitle>
            <Muted>{line}</Muted>
          </Pressable>
          {day.over ? null : <Button title={punchName(kind)} kind={day.due ? 'primary' : 'secondary'} onPress={() => punch(workday.clockUrl, kind)} loading={isPending} disabled={busy} style={styles.pill} />}
        </Card>
        {failed ? <ErrorBox message={errorMessage(failed)} /> : null}
      </View>
    );
  }
  return (
    <Card style={day.due ? { borderColor: colors.primary, borderWidth: 1 } : null}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Muted>{workday.own ? 'Work times, today only' : 'Work times'}</Muted>
        <Link text="Show less" onPress={() => setOpen(false)} />
      </Row>
      <Text style={styles.title}>{words.title}</Text>
      <Muted>{words.detail}</Muted>

      <View style={styles.windows}>
        {stepPairs(day.steps).map((pair) => {
          const past = [pair.in, pair.out].every((s) => s && (s.state === 'marked' || s.state === 'assumed'));
          const guess = [pair.in, pair.out].some((s) => s?.state === 'assumed');
          const running = !past && (pair.in.state === 'marked' || pair.in.state === 'assumed');
          const text = `${pair.in.time} – ${pair.out?.time ?? 'now'}`;
          return (
            <View
              key={pair.in.time}
              accessible
              accessibilityLabel={`${text}${past ? ', done' : running ? ', now' : ''}${guess ? ', from your plan' : ''}`}
              style={[styles.window, past && { backgroundColor: colors.goodBg, borderColor: colors.good }, running && { backgroundColor: '#e0e7ff', borderColor: colors.primary }, guess && { borderStyle: 'dashed' }]}
            >
              <Text style={styles.windowText}>{text}</Text>
            </View>
          );
        })}
      </View>

      <Muted>
        {fmtMinutes(day.workedMinutes)} of {fmtMinutes(day.targetMinutes)}
        {!day.sure && day.workedMinutes > 0 ? ', going by your plan' : ''}
        {finish ? ` · ${finish.text}` : ''}
      </Muted>
      {workday.half && !workday.own ? <Text style={styles.warn}>Half of today is off. Change today’s times to match.</Text> : null}

      {failed ? (
        <View style={{ marginTop: space.md }}>
          <ErrorBox message={errorMessage(failed)} />
        </View>
      ) : null}
      <Button title={punchName(kind)} kind={day.due ? 'primary' : 'secondary'} onPress={() => punch(workday.clockUrl, kind)} loading={isPending} disabled={busy} style={{ marginTop: space.md }} />
      {workday.clockUrl ? <Muted style={{ textAlign: 'center', marginTop: space.xs } as never}>Opens {new URL(workday.clockUrl).host}, where you punch</Muted> : null}
      {day.due ? <Button title={`I already did, at ${day.due.time}`} kind="ghost" onPress={() => punch(null, day.due!.kind, day.due!.time)} disabled={busy} /> : null}
      <Row style={{ justifyContent: 'space-between', marginTop: space.xs }}>
        {last ? <Button title={`Undo check-${last.kind} ${last.time}`} kind="ghost" onPress={() => undo.mutate()} disabled={busy} /> : <View />}
        <Button title="Change times" kind="ghost" onPress={edit} />
      </Row>
      {workday.notify ? <RemindersOff onAllowed={() => void schedulePunches(workday.reminders)} /> : null}
    </Card>
  );
}

/** Only shown while this phone may not remind anyone. */
export function RemindersOff({ onAllowed }: { onAllowed: () => void }) {
  const [permission, setPermission] = useState<ReminderPermission | null>(null);
  const read = useCallback(() => void reminderPermission().then(setPermission), []);
  // Also after a visit to the phone's own settings.
  useEffect(() => {
    read();
    const listener = AppState.addEventListener('change', (state) => state === 'active' && read());
    return () => listener.remove();
  }, [read]);
  if (permission === 'denied') return <Muted style={{ marginTop: space.sm } as never}>This phone blocks notifications for Workberry. Allow them in the phone’s settings to be told at each time.</Muted>;
  if (permission !== 'ask') return null;
  return (
    <Button
      title="Tell me on this phone"
      kind="secondary"
      style={{ marginTop: space.sm }}
      onPress={() =>
        void askForReminders().then((answer) => {
          setPermission(answer);
          if (answer === 'granted') onAllowed();
        })
      }
    />
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pill: { borderRadius: 999 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text, letterSpacing: -0.3, marginTop: 2 },
  windows: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.md },
  window: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, paddingHorizontal: space.sm, paddingVertical: 6 },
  windowText: { fontSize: 14, color: colors.text, fontVariant: ['tabular-nums'] },
  warn: { fontSize: 14, fontWeight: '500', color: colors.warning, marginTop: space.xs },
});
