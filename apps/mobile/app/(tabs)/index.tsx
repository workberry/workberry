/** Today: logged against the target, the week to tap a day in, and what you logged so far. */
import type { Summary } from '@workberry/api-client';
import { joinLeave } from '@workberry/core/capacity';
import { WEEKEND_DAYS, formatRangeLabel, weekdayName } from '@workberry/core/time';
import { router } from 'expo-router';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { needsTeam, useDayWorklogs, useMe, useSettings, useSummary, useTimeOff, useWorkday } from '../../src/api';
import { useAuth } from '../../src/auth';
import { longDay } from '../../src/components/EntryForm';
import { EntryList } from '../../src/components/EntryList';
import { Progress } from '../../src/components/Progress';
import { Button, Card, Link, LoadError, Loading, Muted, Row, Screen, Subtitle } from '../../src/components/ui';
import { WorkdayCard } from '../../src/components/WorkdayCard';
import { usePull } from '../../src/hooks';
import { UnsureEntries } from '../../src/safeLog';
import { colors, fmtMinutes, radius, space, statusColors } from '../../src/theme';

const TOP = ['top', 'left', 'right'] as const;

/** What is left, rather than a verdict: a day that has just begun is not behind. */
function statusLabel(today: Summary['today'], noHours: boolean): string {
  if (today.status === 'off') return noHours ? 'No hours expected' : 'Day off';
  if (today.status === 'good') return 'Target met';
  return `${fmtMinutes(today.remainingMinutes)} to go`;
}

/** `1.5h` */
const inHours = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10}h`;

export default function Today() {
  const { phone } = useAuth();
  const me = useMe();
  const summary = useSummary();
  const day = useDayWorklogs(summary.data?.date);
  const timeOff = useTimeOff();
  const workday = useWorkday();
  const weekendDays = useSettings().data?.weekendDays ?? WEEKEND_DAYS;
  const pull = usePull(() => Promise.all([summary.refetch(), day.refetch(), workday.refetch(), ...(phone ? [] : [timeOff.refetch()])]));

  if (summary.isPending) return <Screen scroll={false} edges={TOP}><Loading label={phone ? 'Reading Jira…' : undefined} /></Screen>;
  if (!summary.data || needsTeam(summary.error)) {
    return (
      <Screen edges={TOP}>
        <LoadError query={summary} what="today" />
        <UnsureEntries />
      </Screen>
    );
  }
  const s = summary.data;
  // The day is not over, so what is missing is not red yet.
  const tone = statusColors(s.today.status === 'critical' ? 'warning' : s.today.status);
  const next = joinLeave(timeOff.data?.filter((d) => d.accountId === me.data?.accountId) ?? [], weekendDays).find((leave) => leave.to >= s.date);
  const missed = s.week.find((d) => d.date < s.date && d.capacityMinutes > 0 && d.loggedMinutes === 0);

  return (
    <Screen scroll={false} style={{ padding: 0, gap: 0 }} edges={TOP}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} />}>
        <LoadError query={summary} what="today" />
        <UnsureEntries />

        <View style={{ gap: space.sm }}>
          <View>
            <Muted>{[longDay(s.date), me.data?.teamName].filter(Boolean).join(' · ')}</Muted>
            <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={styles.big}>
                {fmtMinutes(s.today.loggedMinutes)} <Text style={styles.of}>of {fmtMinutes(s.today.targetMinutes)}</Text>
              </Text>
              <Text style={[styles.left, { color: tone.fg }]}>{statusLabel(s.today, me.data?.dailyTargetMinutes === 0)}</Text>
            </Row>
          </View>
          <Progress done={s.today.loggedMinutes} of={s.today.targetMinutes} color={tone.fg} />
        </View>

        <Card style={styles.week}>
          {s.week.map((d) => (
            <Day key={d.date} day={d} today={s.date} />
          ))}
        </Card>

        {missed ? (
          <Card style={styles.line}>
            <View style={{ flex: 1 }}>
              <Subtitle>{longDay(missed.date).split(' ')[0]} has nothing logged</Subtitle>
              <Muted>See what Jira says you did</Muted>
            </View>
            <Button title={`Fill ${longDay(missed.date).split(' ')[0]}`} kind="soft" onPress={() => openDay(missed.date)} style={styles.pill} />
          </Card>
        ) : null}

        <Card>
          <Row style={{ justifyContent: 'space-between', marginBottom: space.sm }}>
            <Subtitle>Logged today</Subtitle>
            {s.today.remainingMinutes > 0 ? <Link text="Fill today" onPress={() => openDay(s.date)} /> : null}
          </Row>
          {day.isPending ? <Loading /> : null}
          {day.error && !day.data ? <LoadError query={day} what="today’s entries" /> : null}
          {day.data?.length === 0 ? <Muted>Nothing yet.</Muted> : null}
          {day.data ? <EntryList entries={day.data} /> : null}
        </Card>

        <WorkdayCard />

        {phone ? null : (
          <Card style={styles.line}>
            <View style={{ flex: 1 }}>
              <Subtitle>Time off</Subtitle>
              <Muted>{next ? `${next.from <= s.date ? 'Off now' : 'Next off'}: ${formatRangeLabel(next.from, next.to)}${next.kind === 'half' ? (next.from === next.to ? ', half day' : ', half days') : ''}` : 'Nothing planned'}</Muted>
            </View>
            <Button title={next ? 'Change' : 'Mark'} kind="secondary" onPress={() => router.push(next ? { pathname: '/time-off', params: { date: next.from } } : '/time-off')} style={styles.pill} />
          </Card>
        )}

        {s.sprint ? (
          <Muted>
            {s.sprint.state === 'closed' ? `No sprint is running. ${s.sprint.name} has ended` : s.sprint.name}: {fmtMinutes(s.sprint.loggedMinutes)} logged of {fmtMinutes(s.sprint.expectedToDateMinutes)} expected{s.sprint.state === 'closed' ? '' : ' so far'}
            {s.sprint.missingToDateMinutes > 0 ? ` (${fmtMinutes(s.sprint.missingToDateMinutes)} missing)` : ''}
          </Muted>
        ) : null}
      </ScrollView>
      <View style={styles.foot}>
        <Button title="Log work" onPress={() => router.push('/log')} />
      </View>
    </Screen>
  );
}

const openDay = (date: string) => router.push({ pathname: '/day/[date]', params: { date } });

/** One day of the week. Only a day that is over can have been missed; the days ahead cannot be filled. */
function Day({ day, today }: { day: Summary['week'][number]; today: string }) {
  const ahead = day.date > today;
  const off = day.capacityMinutes === 0;
  const short = !off && day.date < today && day.loggedMinutes < day.capacityMinutes;
  const look = day.isToday
    ? { bg: colors.primary, fg: colors.primaryText }
    : short && day.loggedMinutes === 0
      ? { bg: colors.criticalBg, fg: colors.critical }
      : short
        ? { bg: colors.warningBg, fg: colors.warningText }
        : day.loggedMinutes > 0
          ? { bg: colors.goodBg, fg: colors.good }
          : { bg: off ? colors.offBg : 'transparent', fg: colors.muted };
  const words = `${longDay(day.date)}: ${ahead ? 'still to come' : `${fmtMinutes(day.loggedMinutes)}${off ? ' logged' : ` of ${fmtMinutes(day.capacityMinutes)}`}`}`;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={words} accessibilityState={{ disabled: ahead }} disabled={ahead} onPress={() => openDay(day.date)} style={({ pressed }) => [styles.day, { backgroundColor: look.bg }, pressed && { opacity: 0.6 }]}>
      <Text style={[styles.dayName, { color: look.fg }]}>{weekdayName(day.date)}</Text>
      <Text style={[styles.dayNumber, { color: look.fg }]}>{Number(day.date.slice(8))}</Text>
      <Text style={[styles.dayName, { color: look.fg }]}>{ahead || (off && day.loggedMinutes === 0) ? ' ' : inHours(day.loggedMinutes)}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.md },
  big: { fontSize: 34, fontWeight: '700', color: colors.text, letterSpacing: -0.5 },
  of: { fontSize: 17, fontWeight: '500', color: colors.muted },
  left: { fontSize: 15, fontWeight: '700' },
  week: { flexDirection: 'row', gap: 4, padding: space.sm },
  day: { flex: 1, alignItems: 'center', paddingVertical: space.sm, borderRadius: radius.md, gap: 1 },
  dayName: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  dayNumber: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pill: { borderRadius: 999 },
  foot: { paddingHorizontal: space.lg, paddingVertical: space.md },
});
