/** Fill this day: what Jira says you did, offered to be checked and logged one ticket at a time. */
import Ionicons from '@expo/vector-icons/Ionicons';
import type { DayHints, DayWorklog, HintTicket } from '@workberry/api-client';
import { isValidDate, toMinutes } from '@workberry/core/time';
import { clockTime, countsByDefault, dayAxis, fillDay, stretchWords, type FillEntry, type MinuteSpan } from '@workberry/core/workday';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDayHints, useDayWorklogs, useSummary } from '../../src/api';
import { Hours, Legend, Stretches } from '../../src/components/DayPicture';
import { longDay } from '../../src/components/EntryForm';
import { EntryList } from '../../src/components/EntryList';
import { Progress } from '../../src/components/Progress';
import { Button, Card, Link, LoadError, Loading, Muted, Row, Screen, Subtitle, Title } from '../../src/components/ui';
import { usePull } from '../../src/hooks';
import { UnsureEntries } from '../../src/safeLog';
import { colors, fmtMinutes, radius, space } from '../../src/theme';

const EDGES = ['left', 'right'] as const;

export default function DayPage() {
  const { date = '' } = useLocalSearchParams<{ date: string }>();
  if (!isValidDate(date)) return <Screen><Muted>There is no such day.</Muted></Screen>;
  return <Day key={date} date={date} />;
}

function Day({ date }: { date: string }) {
  const summary = useSummary();
  const entries = useDayWorklogs(date);
  const planned = summary.data?.week.find((d) => d.date === date)?.capacityMinutes;
  const minutes = (entries.data ?? []).reduce((sum, w) => sum + w.timeSpentSeconds / 60, 0);
  const isFull = planned !== undefined && planned > 0 && entries.data !== undefined && minutes >= planned;
  // Asking Jira takes many questions, and a full day needs no answer.
  const hints = useDayHints(date, entries.data !== undefined && !isFull);
  const target = planned ?? hints.data?.targetMinutes;
  const pull = usePull(() => Promise.all([entries.refetch(), summary.refetch(), ...(isFull ? [] : [hints.refetch()])]));
  const past = summary.data ? date < summary.data.date : false;
  const log = () => router.push({ pathname: '/log', params: { date } });

  return (
    <Screen scroll={false} style={{ padding: 0 }} edges={EDGES}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl {...pull} />}>
        <Title>{longDay(date)}</Title>
        {entries.data && target !== undefined ? (
          <View style={{ gap: space.sm }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={styles.sum}>
                <Text style={{ fontWeight: '700' }}>{fmtMinutes(minutes)}</Text>
                {target > 0 ? ` of ${fmtMinutes(target)}` : ''} logged
              </Text>
              {target > 0 ? <Text style={[styles.left, { color: isFull ? colors.good : past ? colors.critical : colors.warningText }]}>{isFull ? 'Done' : `${fmtMinutes(target - minutes)} to go`}</Text> : null}
            </Row>
            <Progress done={minutes} of={target} color={colors.good} />
          </View>
        ) : null}
        <LoadError query={entries} what="what is logged" />
        <UnsureEntries />

        {isFull ? (
          <Card>
            <Text style={styles.fullTitle}>This day is full</Text>
            <Muted style={{ marginBottom: space.md }}>{minutes > planned ? `${fmtMinutes(minutes)} are` : `All ${fmtMinutes(planned)} are`} in Jira. Nothing is left to log.</Muted>
            <EntryList entries={entries.data} />
            <Button title="Back to Today" onPress={() => router.back()} style={{ marginTop: space.md }} />
          </Card>
        ) : (
          <>
            <LoadError query={hints} what="what Jira says you did" />
            {(entries.isPending || hints.isPending) && !entries.error && !hints.error ? <Loading label="Reading Jira…" /> : null}
            {hints.data && entries.data ? <Suggestions hints={hints.data} entries={entries.data} timeZone={summary.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone} /> : null}
            {entries.data?.length ? (
              <Card>
                <Subtitle>Logged on this day</Subtitle>
                <View style={{ marginTop: space.sm }}>
                  <EntryList entries={entries.data} />
                </View>
              </Card>
            ) : null}
          </>
        )}
        {entries.data ? <Button title={isFull ? 'Log more on this day' : 'Log something else'} kind="ghost" onPress={log} /> : null}
      </ScrollView>
    </Screen>
  );
}

/** Why a ticket is offered: `In Progress from 14:45 · You commented at 11:30`. */
function reasonOf(ticket: HintTicket, date: string, timeZone: string): string {
  const moments = ticket.moments.filter((m) => m.kind === 'commented' || !ticket.stretches.length);
  return [...ticket.stretches.map((s) => stretchWords(s, date, timeZone)), ...moments.map((m) => (m.kind === 'commented' ? `You commented at ${clockTime(m.at)}` : `You moved it, ${m.text}, at ${clockTime(m.at)}`))].join(' · ');
}

function Suggestions({ hints, entries, timeZone }: { hints: DayHints; entries: readonly DayWorklog[]; timeZone: string }) {
  /** Ticked or unticked by hand. Logging on a ticket ends that choice, or it would be offered more time at once. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, { on: boolean; logged: number }>>(() => new Map());
  const [all, setAll] = useState(false);

  const logged = useMemo(() => entries.map((w) => ({ key: w.issueKey, start: toMinutes(w.startedTime), end: toMinutes(w.startedTime) + Math.round(w.timeSpentSeconds / 60) })), [entries]);
  const loggedOn = (key: string) => logged.filter((l) => l.key === key).reduce((sum, l) => sum + l.end - l.start, 0);
  const loggedKeys = new Set(logged.map((l) => l.key));
  const byDefault = (t: HintTicket) => countsByDefault(t, hints.spans, loggedKeys);
  const counted = (t: HintTicket) => {
    const choice = chosen.get(t.key);
    return choice && choice.logged === loggedOn(t.key) ? choice.on : byDefault(t);
  };
  const day = fillDay({ spans: hints.spans, logged, targetMinutes: hints.targetMinutes, tickets: hints.tickets.filter(counted) });
  const shares = new Map(day.entries.map((e) => [e.key, e]));
  // In the order the day went, as far as it is known.
  const main = hints.tickets.filter((t) => byDefault(t) || loggedKeys.has(t.key));
  const others = hints.tickets.filter((t) => !main.includes(t));
  const shown = all || main.length === 0 ? [...main, ...others] : main;
  const axis = dayAxis(hints, logged);

  if (hints.targetMinutes === 0 && !hints.tickets.length) return <Muted>No hours are expected of you on this day.</Muted>;
  return (
    <>
      <View style={{ gap: 2 }}>
        <Text style={styles.heading}>What Jira says you did</Text>
        <Muted>{hints.targetMinutes === 0 ? 'No hours are expected of you on this day.' : 'Estimates to check. Nothing is logged until you say so.'}</Muted>
      </View>
      {hints.tickets.length === 0 ? (
        <Card>
          <Muted>Jira shows no ticket of yours in progress, moved or commented on that day.</Muted>
        </Card>
      ) : (
        <>
          {day.gapMinutes > 0 && day.unexplainedMinutes > 0 ? (
            <View style={styles.note}>
              <Text style={styles.noteText}>Nothing in Jira accounts for the other {fmtMinutes(day.unexplainedMinutes)}. Log it yourself if you know what it was.</Text>
            </View>
          ) : null}
          {main.length === 0 ? <Muted>Nothing was in {hints.workStatus} during your work times. Tick a ticket if you worked on it.</Muted> : null}
          <Legend workStatus={hints.workStatus} others={shown.some((t) => t.stretches.some((s) => !s.working))} />
          <Card style={{ paddingVertical: space.md }}>
            <View style={{ marginLeft: 38 }}>
              <Hours axis={axis} />
            </View>
            {shown.map((t, i) => (
              <Ticket
                key={t.key}
                ticket={t}
                spans={hints.spans}
                axis={axis}
                first={i === 0}
                counted={counted(t)}
                share={shares.get(t.key)}
                loggedMinutes={loggedOn(t.key)}
                reason={reasonOf(t, hints.date, timeZone)}
                date={hints.date}
                onToggle={() => setChosen((now) => new Map(now).set(t.key, { on: !counted(t), logged: loggedOn(t.key) }))}
              />
            ))}
          </Card>
          {main.length > 0 && others.length > 0 ? <Link text={all ? 'Show fewer tickets' : `${others.length} more ${others.length === 1 ? 'ticket' : 'tickets'}, not counted`} onPress={() => setAll(!all)} style={{ alignSelf: 'center', paddingVertical: space.xs }} /> : null}
        </>
      )}
      {hints.spansFrom === 'guess' && hints.tickets.length > 0 ? <Muted>The hours at work are a guess, as you have no work times set.</Muted> : null}
      {hints.partial ? <Muted>Jira could not be asked about everything, so a ticket you passed on or only commented on may be missing.</Muted> : null}
    </>
  );
}

function Ticket({ ticket, spans, axis, first, counted, share, loggedMinutes, reason, date, onToggle }: { ticket: HintTicket; spans: readonly MinuteSpan[]; axis: MinuteSpan; first: boolean; counted: boolean; share: FillEntry | undefined; loggedMinutes: number; reason: string; date: string; onToggle: () => void }) {
  const done = loggedMinutes > 0 && !share;
  const words = share ? `${fmtMinutes(share.minutes)} from ${share.start}` : loggedMinutes > 0 ? `Logged ${fmtMinutes(loggedMinutes)}` : counted ? 'No time left for it' : 'Not counted';
  return (
    <View style={[styles.ticket, !first && styles.divider]}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: counted || done }} accessibilityLabel={done ? `${ticket.key} is logged. Offer more time` : `Count ${ticket.key} for this day`} onPress={onToggle} hitSlop={12} style={({ pressed }) => [{ width: 26 }, pressed && { opacity: 0.6 }]}>
        <Ionicons name={done && !counted ? 'checkmark-circle' : counted ? 'checkbox' : 'square-outline'} size={26} color={done && !counted ? colors.good : counted ? colors.primary : colors.muted} />
      </Pressable>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.key}>{ticket.key}</Text>
        <Text style={styles.summary} numberOfLines={1}>{ticket.summary}</Text>
        <Stretches axis={axis} spans={spans} ticket={ticket} faded={!counted && !done} />
        <Row style={{ gap: space.md }}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.share, done ? { color: colors.good } : !share ? { color: colors.muted } : null]}>{words}</Text>
            {share && loggedMinutes > 0 ? <Text style={[styles.reason, { color: colors.good }]}>{fmtMinutes(loggedMinutes)} logged already</Text> : null}
            <Text style={styles.reason}>{reason}</Text>
          </View>
          {share ? (
            <Button
              title="Check"
              kind="soft"
              onPress={() => router.push({ pathname: '/check', params: { key: ticket.key, summary: ticket.summary, reason, date, minutes: String(share.minutes), start: share.start } })}
              style={{ borderRadius: 999 }}
            />
          ) : null}
        </Row>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, paddingTop: space.xs, paddingBottom: 96, gap: space.md },
  sum: { fontSize: 15, color: colors.text, fontVariant: ['tabular-nums'] },
  left: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  heading: { fontSize: 18, fontWeight: '700', color: colors.text },
  fullTitle: { fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: 2 },
  note: { backgroundColor: colors.warningBg, borderRadius: radius.md, padding: space.md },
  noteText: { fontSize: 14, lineHeight: 20, color: colors.warningText },
  ticket: { flexDirection: 'row', gap: space.md, paddingVertical: space.md },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  key: { fontSize: 13, fontWeight: '700', color: colors.primary },
  summary: { fontSize: 15, color: colors.text },
  share: { fontSize: 15, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  reason: { fontSize: 13, color: '#475569' },
});
