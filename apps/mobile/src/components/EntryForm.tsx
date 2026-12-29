/** The parts of a time entry, the same wherever one is made or changed. */
import { endOfWork, formatDateLabel, formatDuration, isValidTime, parseDuration, typeTime } from '@workberry/core/time';
import { useRef, useState, type ReactNode, type Ref } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type ScrollViewInstance } from 'react-native';
import { colors, radius, space } from '../theme';
import { Card, Label, Round } from './ui';

const STEP = 900;
const LONGEST = 24 * 3600;

/** Seconds, or why the text is not a duration. */
function readDuration(text: string): { seconds: number; problem: string | null } {
  try {
    const seconds = parseDuration(text);
    if (seconds > LONGEST) return { seconds: 0, problem: 'One entry can be 24h at most' };
    return { seconds, problem: seconds < 60 ? 'At least 1m' : null };
  } catch {
    return { seconds: 0, problem: 'Try 1h 30m, 45m or 1.5' };
  }
}

export interface Duration {
  text: string;
  seconds: number;
  problem: string | null;
  set: (text: string) => void;
}

export function useDuration(seconds: number): Duration {
  const [text, set] = useState(() => formatDuration(seconds));
  return { text, set, ...readDuration(text) };
}

export function Dial({ duration }: { duration: Duration }) {
  const { text, seconds, problem, set } = duration;
  const step = (by: number) => set(formatDuration(Math.min(LONGEST, Math.max(STEP, seconds + by))));
  return (
    <>
      <View style={styles.dial}>
        <Round name="remove" label="15 minutes less" onPress={() => step(-STEP)} disabled={!problem && seconds <= STEP} />
        <TextInput
          value={text}
          onChangeText={set}
          onBlur={() => !problem && set(formatDuration(seconds))}
          accessibilityLabel="Time spent"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          selectTextOnFocus
          style={[styles.big, problem && text.trim() ? { color: colors.critical } : null]}
        />
        <Round name="add" label="15 minutes more" onPress={() => step(STEP)} disabled={seconds >= LONGEST} />
      </View>
      <Text style={[styles.hint, problem && { color: colors.critical }]}>{problem ?? 'Tap the time to type your own'}</Text>
    </>
  );
}

/** `Started at 09:30 to 14:00`, the start being typed. */
export function StartTime({ label = 'Started at', time, onChange, duration }: { label?: ReactNode; time: string; onChange: (time: string) => void; duration: Duration }) {
  const valid = isValidTime(time);
  const end = valid && !duration.problem ? endOfWork(time, duration.seconds) : null;
  return (
    <View style={styles.start}>
      {typeof label === 'string' ? <Text style={styles.startText}>{label}</Text> : label}
      <TextInput
        value={time}
        onChangeText={(text) => onChange(typeTime(text))}
        accessibilityLabel="Start time"
        keyboardType="number-pad"
        maxLength={5}
        selectTextOnFocus
        placeholder="09:30"
        placeholderTextColor={colors.faint}
        style={[styles.time, !valid && { borderColor: colors.critical }]}
      />
      <Text style={[styles.until, !valid && { color: colors.critical }]}>{!valid ? 'Use 24h time, like 14:30' : end ? `to ${end.time}${end.nextDay ? ' next day' : ''}` : ''}</Text>
    </View>
  );
}

/** What was worked on. While typing, it and the button below it stay above the keyboard. */
export function CommentCard({ value, onChange, page }: { value: string; onChange: (text: string) => void; page: Ref<ScrollViewInstance> & { current: ScrollViewInstance | null } }) {
  const typing = useRef(false);
  const showEnd = () => typing.current && page.current?.scrollToEnd({ animated: true });
  return (
    <Card>
      <Label>Comment (optional)</Label>
      <TextInput
        value={value}
        onChangeText={onChange}
        onFocus={() => {
          typing.current = true;
          setTimeout(showEnd, 300); // once the keyboard is up
        }}
        onBlur={() => {
          typing.current = false;
        }}
        onContentSizeChange={showEnd}
        accessibilityLabel="Comment"
        placeholder="What did you work on?"
        placeholderTextColor={colors.faint}
        multiline
        scrollEnabled={false}
        maxLength={5000}
        style={styles.comment}
      />
    </Card>
  );
}

export function TicketCard({ ticket, note, onChange }: { ticket: { key: string; summary: string }; note?: string; onChange?: () => void }) {
  const card = (
    <Card style={styles.ticket}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.key}>{ticket.key}</Text>
        {ticket.summary ? (
          <Text numberOfLines={2} style={styles.summary}>
            {ticket.summary}
          </Text>
        ) : null}
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      {onChange ? <Text style={styles.link}>Change</Text> : null}
    </Card>
  );
  if (!onChange) return card;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${ticket.key}, ${ticket.summary}. Change ticket`} onPress={onChange} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {card}
    </Pressable>
  );
}

/** `Monday 28 Dec` */
export function longDay(date: string): string {
  const name = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  return `${name} ${formatDateLabel(date).split(' ').slice(1).join(' ')}`;
}

const styles = StyleSheet.create({
  dial: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.xs },
  big: { flex: 1, fontSize: 40, fontWeight: '700', letterSpacing: -0.5, color: colors.text, textAlign: 'center', paddingVertical: 4 },
  hint: { fontSize: 13, color: colors.muted, textAlign: 'center', marginBottom: space.md },
  start: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.md },
  startText: { fontSize: 15, color: colors.text },
  time: { width: 84, minHeight: 44, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, textAlign: 'center', fontSize: 17, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  until: { flex: 1, fontSize: 15, color: colors.muted, fontVariant: ['tabular-nums'] },
  comment: { minHeight: 64, fontSize: 16, color: colors.text, textAlignVertical: 'top', paddingTop: 4 },
  ticket: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  key: { fontSize: 13, fontWeight: '600', color: colors.primary },
  summary: { fontSize: 15, color: colors.text },
  note: { fontSize: 13, color: colors.muted },
  link: { fontSize: 15, fontWeight: '600', color: colors.primary },
});
