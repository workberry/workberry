/** A day drawn for "Fill this day": the work times, when a ticket was in hand, and what was done on it. */
import type { HintTicket } from '@workberry/api-client';
import { DAY_END, isOnAxis, placeOn, type MinuteSpan } from '@workberry/core/workday';
import { StyleSheet, Text, View } from 'react-native';
import { colors, space } from '../theme';

const WORKING = '#6366f1';
const WAITING = '#64748b';
const AT_WORK = '#cbd5e1';

export function Legend({ workStatus, others }: { workStatus: string; others: boolean }) {
  return (
    <View style={styles.legend}>
      <Key swatch={<View style={[styles.swatch, { height: 11, borderRadius: 2, backgroundColor: AT_WORK }]} />} text="At work" />
      <Key swatch={<View style={[styles.swatch, { backgroundColor: WORKING }]} />} text={workStatus} />
      {others ? <Key swatch={<View style={[styles.swatch, { backgroundColor: WAITING }]} />} text="Another status" /> : null}
      <Key swatch={<View style={styles.dot} />} text="You moved it or commented" />
    </View>
  );
}

function Key({ swatch, text }: { swatch: React.ReactNode; text: string }) {
  return (
    <View style={styles.legendKey}>
      {swatch}
      <Text style={styles.small}>{text}</Text>
    </View>
  );
}

/** The hours along the top, few enough to read. */
export function Hours({ axis }: { axis: MinuteSpan }) {
  const hours = (axis.end - axis.start) / 60;
  const every = Math.max(1, Math.ceil(hours / 4));
  const marks = Array.from({ length: Math.floor(hours / every) + 1 }, (_, i) => axis.start + i * every * 60);
  return (
    <View style={{ height: 18 }} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {marks.map((m) => (
        <Text key={m} style={[styles.hour, m === axis.end ? { right: 0, textAlign: 'right' } : m === axis.start ? { left: 0, textAlign: 'left' } : { left: placeOn(axis, { start: m, end: m }).left, marginLeft: -20, textAlign: 'center' }]}>
          {m >= DAY_END ? 24 : m / 60}
        </Text>
      ))}
    </View>
  );
}

export function Stretches({ axis, spans, ticket, faded }: { axis: MinuteSpan; spans: readonly MinuteSpan[]; ticket: HintTicket; faded: boolean }) {
  return (
    <View style={styles.bar} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {spans.map((s) => (
        <View key={s.start} style={[styles.work, placeOn(axis, s)]} />
      ))}
      {ticket.stretches.filter((s) => isOnAxis(axis, s)).map((s) => (
        <View key={`${s.start}-${s.status}`} style={[styles.stretch, placeOn(axis, s), { backgroundColor: s.working ? WORKING : WAITING }, faded && { opacity: 0.45 }]} />
      ))}
      {ticket.moments.map((m, i) => (
        <View key={i} style={[styles.dot, styles.moment, { left: placeOn(axis, { start: m.at, end: m.at }).left }]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 4 },
  legendKey: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 16, height: 8, borderRadius: 4 },
  small: { fontSize: 13, color: '#475569' },
  hour: { position: 'absolute', width: 40, fontSize: 12, color: '#475569', fontVariant: ['tabular-nums'] },
  bar: { height: 18, justifyContent: 'center' },
  work: { position: 'absolute', top: 0, bottom: 0, borderRadius: 3, backgroundColor: AT_WORK },
  stretch: { position: 'absolute', height: 8, borderRadius: 4 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.text, borderWidth: 1.5, borderColor: colors.card },
  moment: { position: 'absolute', marginLeft: -5 },
});
