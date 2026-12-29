/** Time off: tap the days, save. Kept in Workberry only; it lowers capacity and the daily target. */
import type { TimeOffDay } from '@workberry/api-client';
import { calendarConfig, joinLeave, leaveCost, leaveLengthLabel, leaveOn, type Leave } from '@workberry/core/capacity';
import { formatRangeLabel } from '@workberry/core/time';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { errorMessage, useMe, useMembers, useSetTimeOff, useSettings, useSummary, useTeamCalendar, useTimeOff } from '../src/api';
import { MonthPicker, type DayRange } from '../src/components/MonthPicker';
import { Button, Card, Chip, ErrorBox, Field, LoadError, Loading, Muted, Row, Screen, Subtitle } from '../src/components/ui';
import { colors, fmtMinutes, space } from '../src/theme';

interface Person {
  accountId: string;
  displayName: string;
  dailyTargetMinutes: number;
}

export default function TimeOff() {
  const params = useLocalSearchParams<{ date?: string }>();
  const me = useMe();
  const summary = useSummary();
  const timeOff = useTimeOff();
  const calendar = useTeamCalendar();
  // A lead marks leave for the core team too, so only a lead needs to know who that is.
  const lead = me.data?.role === 'lead';
  const members = useMembers(lead);
  const settings = useSettings();

  // Only what never arrived stops the form: a failed refresh must not take away what is being typed.
  const failed = [me, summary, timeOff, calendar, settings, ...(lead ? [members] : [])].find((query) => query.error && !query.data);
  if (failed) {
    return (
      <Screen>
        <LoadError query={failed} what="the time off" />
      </Screen>
    );
  }
  if (!me.data || !summary.data || !timeOff.data || !calendar.data || !settings.data || (lead && !members.data)) return <Screen scroll={false}><Loading /></Screen>;

  const own: Person = { accountId: me.data.accountId, displayName: me.data.displayName, dailyTargetMinutes: me.data.dailyTargetMinutes };
  const others = (members.data ?? [])
    .filter((m) => m.inCore && m.accountId !== own.accountId)
    .map((m) => ({ accountId: m.accountId, displayName: m.displayName, dailyTargetMinutes: m.dailyTargetMinutes ?? settings.data.dailyTargetMinutes }));
  return <Form people={[own, ...others]} timeOff={timeOff.data} calendar={calendar.data} weekendDays={settings.data.weekendDays} today={summary.data.date} date={params.date} />;
}

function Form({ people, timeOff, calendar, weekendDays, today, date }: { people: Person[]; timeOff: TimeOffDay[]; weekendDays: number[]; calendar: Array<{ date: string; kind: string; note: string | null }>; today: string; date: string | undefined }) {
  const save = useSetTimeOff();
  const [accountId, setAccountId] = useState(people[0]!.accountId);
  const days = timeOff.filter((d) => d.accountId === accountId);
  /** The leave being changed; undefined while marking a new one. */
  const [editing, setEditing] = useState<Leave | undefined>(() => (date ? leaveOn(days, date, weekendDays) : undefined));
  const [range, setRange] = useState<DayRange>(() => (editing ? { from: editing.from, to: editing.to } : { from: date ?? today, to: date ?? today }));
  const [kind, setKind] = useState<Leave['kind']>(editing?.kind ?? 'leave');
  const [reason, setReason] = useState(editing?.reason ?? '');

  const person = people.find((p) => p.accountId === accountId) ?? people[0]!;
  const first = person.displayName.split(' ')[0];
  const mine = accountId === people[0]!.accountId;
  const cost = leaveCost(range.from, range.to, kind, calendarConfig(calendar, person.dailyTargetMinutes, weekendDays));
  const ahead = joinLeave(days, weekendDays).filter((leave) => leave.to >= today);

  const open = (leave: Leave | undefined) => {
    setEditing(leave);
    setRange(leave ? { from: leave.from, to: leave.to } : { from: today, to: today });
    setKind(leave?.kind ?? 'leave');
    setReason(leave?.reason ?? '');
    save.reset();
  };
  const submit = () => {
    const note = reason.trim();
    save.mutate(
      { accountId, ...range, kind, ...(note ? { reason: note } : {}), ...(editing ? { replaces: { from: editing.from, to: editing.to } } : {}) },
      { onSuccess: () => router.back() },
    );
  };
  const remove = (leave: Leave) =>
    Alert.alert('Remove this time off?', `${person.displayName}: ${formatRangeLabel(leave.from, leave.to)}`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => save.mutate({ accountId, from: leave.from, to: leave.to, kind: 'none' }, { onSuccess: () => router.back() }) },
    ]);

  return (
    <Screen>
      <Stack.Screen options={{ title: editing ? 'Change time off' : 'Mark time off' }} />
      {people.length > 1 && !editing ? (
        <View style={styles.people}>
          {people.map((p, index) => (
            <Chip
              key={p.accountId}
              text={index === 0 ? 'Me' : p.displayName}
              on={p.accountId === accountId}
              onPress={() => {
                setAccountId(p.accountId);
                save.reset();
              }}
            />
          ))}
        </View>
      ) : null}
      {editing && !mine ? <Subtitle>{person.displayName}</Subtitle> : null}

      <Card>
        <MonthPicker
          key={editing?.from ?? 'new'}
          value={range}
          onChange={setRange}
          today={today}
          weekendDays={weekendDays}
          off={new Set(days.map((d) => d.date))}
          holidays={new Map(calendar.map((d) => [d.date, d.note ?? (d.kind === 'half' ? 'team half day' : 'team holiday')]))}
        />
        <Text style={styles.range}>{formatRangeLabel(range.from, range.to)}</Text>
        <Muted>{range.from === range.to ? 'For more days, tap the last day.' : 'Weekends are skipped.'}</Muted>
      </Card>

      <Card>
        <Row style={{ marginBottom: space.md }}>
          <Chip text="Whole day" on={kind === 'leave'} onPress={() => setKind('leave')} />
          <Chip text="Half day" on={kind === 'half'} onPress={() => setKind('half')} />
        </Row>
        <Field label="Note (optional, the team can see it)" value={reason} onChangeText={setReason} maxLength={120} placeholder="Annual leave" returnKeyType="done" />
        <Muted>
          {cost.workingDays === 0
            ? 'No working days in these dates.'
            : person.dailyTargetMinutes === 0
              ? `${leaveLengthLabel(cost.workingDays, kind)}. ${mine ? 'You have' : `${first} has`} no hours on the plan, so capacity stays the same.`
              : cost.minutes === 0
                ? 'Already a team half day, so capacity stays the same.'
                : `${leaveLengthLabel(cost.workingDays, kind)}: ${fmtMinutes(cost.minutes)} less capacity.`}
        </Muted>
        {save.error ? (
          <View style={{ marginTop: space.md }}>
            <ErrorBox message={errorMessage(save.error)} />
          </View>
        ) : null}
        <Button title={editing ? 'Save changes' : mine ? 'Mark time off' : `Mark time off for ${first}`} onPress={submit} loading={save.isPending} style={{ marginTop: space.md }} />
        {editing ? (
          <>
            <Button title="Remove" kind="danger" onPress={() => remove(editing)} disabled={save.isPending} style={{ marginTop: space.sm }} />
            <Button title="Mark other days instead" kind="ghost" onPress={() => open(undefined)} disabled={save.isPending} />
          </>
        ) : null}
      </Card>

      {!editing && ahead.length > 0 ? (
        <Card>
          <Subtitle>{mine ? 'Coming up' : `Coming up for ${first}`}</Subtitle>
          {ahead.map((leave) => (
            <Pressable key={leave.from} accessibilityRole="button" onPress={() => open(leave)} style={({ pressed }) => [styles.leave, pressed && { opacity: 0.7 }]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.leaveDates}>{formatRangeLabel(leave.from, leave.to)}</Text>
                {leave.reason ? <Muted numberOfLines={1}>{leave.reason}</Muted> : null}
              </View>
              <Muted>{`${leave.days} ${leave.days === 1 ? 'day' : 'days'}`}</Muted>
            </Pressable>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  range: { fontSize: 17, fontWeight: '600', color: colors.text, marginTop: space.md, marginBottom: 2 },
  leave: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 48, paddingVertical: space.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: space.sm },
  leaveDates: { fontSize: 15, fontWeight: '500', color: colors.text },
});
