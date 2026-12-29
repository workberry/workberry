/** Changing or deleting one of your own entries. */
import type { DayWorklog } from '@workberry/api-client';
import { formatDuration, isValidTime } from '@workberry/core/time';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { errorMessage, isUnreachable, otherEnd, useDayWorklogs, useDeleteWork, useEditWork, useSettings, useSummary } from '../src/api';
import { CommentCard, Dial, longDay, StartTime, TicketCard, useDuration } from '../src/components/EntryForm';
import { MonthPicker } from '../src/components/MonthPicker';
import { Button, Card, ErrorBox, LoadError, Loading, Muted, Row, Screen } from '../src/components/ui';
import { notify } from '../src/notice';
import { colors, space } from '../src/theme';

export default function Entry() {
  const { id, date } = useLocalSearchParams<{ id: string; date: string }>();
  const day = useDayWorklogs(date);
  // Kept as it was when the page opened: it may move to another day, or go, while this closes.
  const [opened, setOpened] = useState<DayWorklog | null>(null);
  const entry = opened ?? day.data?.find((w) => w.id === id) ?? null;
  if (entry && !opened) setOpened(entry);
  if (entry) return <Form entry={entry} />;
  if (day.isPending) return <Screen scroll={false}><Loading /></Screen>;
  return (
    <Screen>
      <LoadError query={day} what="this entry" />
      {day.data ? <Muted>This entry is no longer in Jira.</Muted> : null}
    </Screen>
  );
}

function Form({ entry }: { entry: DayWorklog }) {
  const summary = useSummary();
  const weekendDays = useSettings().data?.weekendDays;
  const duration = useDuration(entry.timeSpentSeconds);
  const [date, setDate] = useState(entry.startedDate);
  const [calendar, setCalendar] = useState(false);
  const [time, setTime] = useState(entry.startedTime);
  const [comment, setComment] = useState(entry.commentText ?? '');
  const [asking, setAsking] = useState(false);
  const page = useRef<ScrollViewInstance>(null);
  const edit = useEditWork();
  const remove = useDeleteWork();
  const { issueKey: key, id } = entry;
  const busy = edit.isPending || remove.isPending;
  const changed = duration.seconds !== entry.timeSpentSeconds || date !== entry.startedDate || time !== entry.startedTime || comment.trim() !== (entry.commentText ?? '').trim();
  const today = summary.data?.date ?? entry.startedDate;
  const error = edit.error ?? remove.error;

  const save = () => {
    remove.reset();
    edit.mutate(
      { key, id, body: { timeSpentSeconds: duration.seconds, date, time, comment: comment.trim() } },
      {
        onSuccess: ({ warnings }) => {
          notify([`Saved ${formatDuration(duration.seconds)} on ${key}`, ...warnings].join('. '));
          router.back();
        },
      },
    );
  };
  const drop = () => {
    edit.reset();
    remove.mutate(
      { key, id },
      {
        onSuccess: () => {
          notify(`Deleted ${entry.timeSpent} on ${key}`);
          router.back();
        },
      },
    );
  };

  return (
    <Screen scroller={page}>
      <TicketCard ticket={{ key, summary: entry.issueSummary }} />
      <Card>
        <Dial duration={duration} />
        <StartTime
          label={
            <Pressable accessibilityRole="button" accessibilityLabel={`${longDay(date)}. Change day`} hitSlop={8} onPress={() => setCalendar((open) => !open)} style={({ pressed }) => pressed && { opacity: 0.6 }}>
              <Text style={styles.day}>{longDay(date)}</Text>
            </Pressable>
          }
          time={time}
          onChange={setTime}
          duration={duration}
        />
        {calendar ? (
          <View style={{ marginTop: space.md }}>
            <MonthPicker
              single
              value={{ from: date, to: date }}
              max={today}
              today={today}
              weekendDays={weekendDays}
              onChange={(range) => {
                setDate(range.from);
                setCalendar(false);
              }}
            />
          </View>
        ) : null}
      </Card>
      <CommentCard value={comment} onChange={setComment} page={page} />
      <Muted>Changes go to Jira. You can only change your own entries.</Muted>
      {error ? <ErrorBox message={isUnreachable(error) ? `${otherEnd()} could not be reached. Trying again is safe.` : errorMessage(error)} /> : null}
      {asking ? (
        <Card style={{ borderColor: colors.critical, gap: space.sm }}>
          <Text style={styles.ask}>Delete this entry from Jira?</Text>
          <Muted>
            {entry.timeSpent} on {key} will be gone. This cannot be undone.
          </Muted>
          <Row>
            <Button title="Keep it" kind="secondary" onPress={() => setAsking(false)} disabled={busy} style={{ flex: 1 }} />
            <Button title="Delete" kind="danger" onPress={drop} loading={remove.isPending} disabled={busy} style={{ flex: 1 }} />
          </Row>
        </Card>
      ) : (
        <>
          <Button title="Save changes" onPress={save} loading={edit.isPending} disabled={busy || !changed || duration.problem !== null || !isValidTime(time)} />
          <Button title="Delete entry" kind="ghost" onPress={() => setAsking(true)} disabled={busy} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  day: { fontSize: 15, fontWeight: '600', color: colors.primary },
  ask: { fontSize: 17, fontWeight: '700', color: colors.text },
});
