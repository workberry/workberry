/** One suggestion of "Fill this day", to be corrected and logged. */
import { formatDuration, isValidTime } from '@workberry/core/time';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, type ScrollViewInstance } from 'react-native';
import { CommentCard, Dial, longDay, StartTime, TicketCard, useDuration } from '../src/components/EntryForm';
import { Button, Card, Screen } from '../src/components/ui';
import { useSafeLog } from '../src/safeLog';
import { colors } from '../src/theme';

export default function CheckAndLog() {
  const { key = '', summary = '', reason = '', date = '', minutes = '60', start = '10:00' } = useLocalSearchParams<Record<'key' | 'summary' | 'reason' | 'date' | 'minutes' | 'start', string>>();
  const duration = useDuration(Number(minutes) * 60);
  const [time, setTime] = useState(start);
  const [comment, setComment] = useState('');
  const page = useRef<ScrollViewInstance>(null);
  const log = useSafeLog(key, date, () => router.back());

  return (
    <Screen scroller={page}>
      <TicketCard ticket={{ key, summary }} note={reason} />
      <Card>
        <Dial duration={duration} />
        <StartTime label={<Text style={styles.day}>{longDay(date)}</Text>} time={time} onChange={setTime} duration={duration} />
      </Card>
      <CommentCard value={comment} onChange={setComment} page={page} />
      {log.problem}
      <Button
        title={duration.problem ? 'Log to Jira' : `Log ${formatDuration(duration.seconds)} to Jira`}
        onPress={() => log.submit(key, { timeSpentSeconds: duration.seconds, date, time, ...(comment.trim() ? { comment: comment.trim() } : {}) })}
        loading={log.busy}
        disabled={log.blocked || duration.problem !== null || !isValidTime(time)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  day: { fontSize: 15, color: colors.text },
});
