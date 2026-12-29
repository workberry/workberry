/** Log work: pick a ticket (or arrive with one), how long, which day, and an optional comment. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { addDays, formatDateLabel, formatDuration, isValidTime, suggestedStart, todayIn } from '@workberry/core/time';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { useMySprint, useSearchIssues, useSettings, useSummary } from '../src/api';
import { CommentCard, Dial, StartTime, TicketCard, useDuration } from '../src/components/EntryForm';
import { MonthPicker } from '../src/components/MonthPicker';
import { Button, Card, Chip, Label, LoadError, Loading, Muted, Row, Screen, Subtitle } from '../src/components/ui';
import { useNow, usePaused } from '../src/hooks';
import { usePeriod } from '../src/period';
import { useSafeLog } from '../src/safeLog';
import { colors, radius, space } from '../src/theme';

const QUICK = [1800, 3600, 7200, 14400];

interface Ticket {
  key: string;
  summary: string;
}

export default function LogWork() {
  const params = useLocalSearchParams<{ key?: string; summary?: string; date?: string }>();
  const summary = useSummary();
  const [ticket, setTicket] = useState<Ticket | null>(params.key ? { key: params.key, summary: params.summary ?? '' } : null);
  const [choosing, setChoosing] = useState(!params.key);

  const duration = useDuration(3600);
  const { seconds, problem } = duration;

  // The team's today and clock, even when they arrive after this sheet opened.
  const zone = summary.data?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = summary.data?.date ?? todayIn(zone);
  const now = useNow();
  const [pickedDate, setPickedDate] = useState<string | null>(params.date ?? null);
  const [calendar, setCalendar] = useState(false);
  const date = pickedDate ?? today;
  const yesterday = addDays(today, -1);

  // Until a time is typed, today's work is taken to have just ended.
  const [typedTime, setTypedTime] = useState<string | null>(null);
  const time = typedTime ?? suggestedStart(date, seconds, zone, now);

  const [comment, setComment] = useState('');
  const page = useRef<ScrollViewInstance>(null);
  const weekendDays = useSettings().data?.weekendDays;
  const log = useSafeLog(ticket?.key, date, () => router.back());
  const remaining = date === today ? (summary.data?.today.remainingMinutes ?? 0) * 60 : 0;

  if (choosing || !ticket) {
    return (
      <TicketPicker
        current={ticket}
        onPick={(next) => {
          setTicket(next);
          setChoosing(false);
          log.reset();
        }}
      />
    );
  }

  const pickDay = (next: string | null) => {
    setPickedDate(next);
    setCalendar(false);
  };
  const submit = () => log.submit(ticket.key, { timeSpentSeconds: seconds, date, time, ...(comment.trim() ? { comment: comment.trim() } : {}) });

  return (
    <Screen scroller={page}>
      <TicketCard ticket={ticket} onChange={() => setChoosing(true)} />

      <Card>
        <Label>Time spent</Label>
        <Dial duration={duration} />
        <Row>
          {QUICK.map((quick) => (
            <Chip key={quick} fill text={formatDuration(quick)} on={!problem && seconds === quick} onPress={() => duration.set(formatDuration(quick))} />
          ))}
        </Row>
        {remaining >= 60 && !QUICK.includes(remaining) ? (
          <Row style={{ marginTop: space.sm }}>
            <Chip fill text={`Rest of today: ${formatDuration(remaining)}`} on={!problem && seconds === remaining} onPress={() => duration.set(formatDuration(remaining))} />
          </Row>
        ) : null}
      </Card>

      <Card>
        <Label>Day</Label>
        <Row>
          <Chip fill text="Today" on={date === today} onPress={() => pickDay(null)} />
          <Chip fill text="Yesterday" on={date === yesterday} onPress={() => pickDay(yesterday)} />
          <Chip fill text={date < yesterday ? formatDateLabel(date) : 'Other day'} label={date < yesterday ? `${formatDateLabel(date, true)}, change day` : 'Other day'} on={date < yesterday} onPress={() => setCalendar((open) => !open)} />
        </Row>
        {calendar ? (
          <View style={{ marginTop: space.md }}>
            <MonthPicker single value={{ from: date, to: date }} max={today} today={today} weekendDays={weekendDays} onChange={(range) => pickDay(range.from)} />
          </View>
        ) : null}
        <StartTime time={time} onChange={setTypedTime} duration={duration} />
      </Card>

      <CommentCard value={comment} onChange={setComment} page={page} />

      {log.problem}
      <Button title={problem ? 'Log work' : `Log ${formatDuration(seconds)}`} onPress={submit} loading={log.busy} disabled={log.blocked || problem !== null || !isValidTime(time)} />
    </Screen>
  );
}

/** Your sprint tickets, open ones first (time is often logged after closing one), or a search. */
function TicketPicker({ current, onPick }: { current: Ticket | null; onPick: (ticket: Ticket) => void }) {
  const [query, setQuery] = useState('');
  const asked = usePaused(query);
  const searching = query.trim().length >= 2;
  const sprint = useMySprint();
  const period = usePeriod();
  const search = useSearchIssues(asked);
  const mine = useMemo(() => {
    const issues = sprint.data?.issues ?? [];
    return [...issues.filter((issue) => issue.statusCategory !== 'done'), ...issues.filter((issue) => issue.statusCategory === 'done')];
  }, [sprint.data]);
  const list = searching ? (search.data ?? []) : mine;
  const source = searching ? search : sprint;

  return (
    <Screen>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.muted} />
        <TextInput value={query} onChangeText={setQuery} accessibilityLabel="Search tickets" placeholder="Search tickets by key or words" placeholderTextColor={colors.faint} autoCorrect={false} autoCapitalize="none" returnKeyType="search" clearButtonMode="while-editing" style={styles.searchInput} />
      </View>
      {current ? <Button kind="ghost" title={`Keep ${current.key}`} onPress={() => onPick(current)} /> : null}
      <Subtitle>{searching ? 'Results' : `Your tickets this ${period}`}</Subtitle>
      {source.isPending ? <Loading /> : null}
      {!source.data ? <LoadError query={source} what="the tickets" /> : null}
      {source.data && list.length === 0 && (!searching || asked === query) ? <Muted>{searching ? 'No ticket matches.' : `Nothing is assigned to you this ${period}. Search for a ticket above.`}</Muted> : null}
      {list.length > 0 ? (
        <Card style={{ paddingVertical: 0 }}>
          {list.map((issue, index) => (
            <Pressable
              key={issue.id}
              accessibilityRole="button"
              accessibilityLabel={`${issue.key}, ${issue.summary}`}
              onPress={() => onPick({ key: issue.key, summary: issue.summary })}
              style={({ pressed }) => [styles.option, index > 0 && styles.divider, pressed && { opacity: 0.6 }]}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={styles.key}>{issue.key}</Text>
                  <Text style={styles.status}>{issue.status ?? ''}</Text>
                </Row>
                <Text numberOfLines={2} style={styles.summary}>
                  {issue.summary}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.faint} />
            </Pressable>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  key: { fontSize: 13, fontWeight: '600', color: colors.primary },
  summary: { fontSize: 15, color: colors.text },
  status: { fontSize: 12, fontWeight: '500', color: colors.muted },
  search: { flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: space.md },
  searchInput: { flex: 1, minHeight: 46, fontSize: 16, color: colors.text },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
});
