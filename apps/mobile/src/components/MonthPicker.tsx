/** A month to tap days on: one day, or first the start and then the end. Shows what is already off. */
import Ionicons from '@expo/vector-icons/Ionicons';
import { WEEKEND_DAYS, formatDateLabel, formatMonthLabel, isWeekend, monthWeeks, startOfMonth } from '@workberry/core/time';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space } from '../theme';

export interface DayRange {
  from: string;
  to: string;
}

const NO_DAYS: ReadonlySet<string> = new Set();
const NO_NOTES: ReadonlyMap<string, string> = new Map();
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function MonthPicker({
  value,
  onChange,
  today,
  weekendDays = WEEKEND_DAYS,
  off = NO_DAYS,
  holidays = NO_NOTES,
  single = false,
  max,
}: {
  value: DayRange;
  onChange: (range: DayRange) => void;
  today: string;
  /** The weekdays nobody works. */
  weekendDays?: readonly number[] | undefined;
  /** Days this person is already off. */
  off?: ReadonlySet<string>;
  /** Team holidays and half days, by date. */
  holidays?: ReadonlyMap<string, string>;
  /** Every tap is the answer; there is no second one. */
  single?: boolean;
  /** The last day that can be picked. */
  max?: string;
}) {
  const [month, setMonth] = useState(() => startOfMonth(value.from));
  /** After a first tap the next one, if later, ends the range. */
  const [open, setOpen] = useState(false);

  const pick = (date: string) => {
    const ends = !single && open && date > value.from;
    onChange(ends ? { from: value.from, to: date } : { from: date, to: date });
    setOpen(!ends);
  };

  return (
    <View>
      <View style={styles.header}>
        <Arrow name="chevron-back" label="Previous month" onPress={() => setMonth(startOfMonth(month, -1))} />
        <Text style={styles.month}>{formatMonthLabel(month)}</Text>
        <Arrow name="chevron-forward" label="Next month" onPress={() => setMonth(startOfMonth(month, 1))} disabled={max !== undefined && startOfMonth(month, 1) > max} />
      </View>
      <View style={styles.week}>
        {WEEKDAYS.map((name) => (
          <Text key={name} style={styles.weekday}>
            {name}
          </Text>
        ))}
      </View>
      {monthWeeks(month).map((week, index) => (
        <View key={index} style={styles.week}>
          {week.map((date, column) => {
            if (!date) return <View key={column} style={styles.cell} />;
            const inside = value.from <= date && date <= value.to;
            const edge = date === value.from || date === value.to;
            const rest = isWeekend(date, weekendDays);
            const holiday = holidays.get(date);
            const taken = off.has(date);
            const late = max !== undefined && date > max;
            const notes = [holiday, taken && 'already off'].filter(Boolean).join(', ');
            return (
              <Pressable
                key={column}
                accessibilityRole="button"
                accessibilityState={{ selected: inside, disabled: late }}
                disabled={late}
                accessibilityLabel={`${formatDateLabel(date, true)}${notes ? `, ${notes}` : ''}`}
                onPress={() => pick(date)}
                style={({ pressed }) => [styles.cell, late && { opacity: 0.35 }, pressed && { opacity: 0.6 }]}
              >
                {inside && value.from !== value.to ? <View style={[styles.band, date === value.from && styles.first, date === value.to && styles.last]} /> : null}
                <View style={[styles.day, edge && styles.edge, !inside && holiday !== undefined && styles.holiday]}>
                  <Text style={[styles.number, rest && { color: colors.faint }, date === today && styles.today, edge && { color: colors.primaryText }]}>{Number(date.slice(8))}</Text>
                </View>
                <View style={[styles.dot, taken && { backgroundColor: colors.primary }]} />
              </Pressable>
            );
          })}
        </View>
      ))}
      {holidays.size > 0 || off.size > 0 ? (
        <View style={styles.legend}>
          {holidays.size > 0 ? (
            <View style={styles.legendItem}>
              <View style={[styles.swatch, styles.holiday]} />
              <Text style={styles.legendText}>Team holiday or half day</Text>
            </View>
          ) : null}
          {off.size > 0 ? (
            <View style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: colors.primary, marginTop: 0 }]} />
              <Text style={styles.legendText}>Already off</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Arrow({ name, label, onPress, disabled = false }: { name: 'chevron-back' | 'chevron-forward'; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} disabled={disabled} hitSlop={6} style={({ pressed }) => [styles.arrow, disabled && { opacity: 0.25 }, pressed && { opacity: 0.6 }]}>
      <Ionicons name={name} size={20} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.sm },
  month: { fontSize: 16, fontWeight: '600', color: colors.text },
  arrow: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', fontSize: 12, color: colors.muted, paddingBottom: 4 },
  cell: { flex: 1, height: 46, alignItems: 'center', paddingTop: 2 },
  /** The strip joining the first day to the last, behind the numbers. */
  band: { position: 'absolute', top: 2, left: 0, right: 0, height: 34, backgroundColor: '#e0e7ff' },
  first: { left: '50%' },
  last: { right: '50%' },
  day: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  edge: { backgroundColor: colors.primary },
  holiday: { backgroundColor: colors.warningBg },
  number: { fontSize: 16, color: colors.text, fontVariant: ['tabular-nums'] },
  today: { fontWeight: '700', color: colors.primary },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 1 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg, rowGap: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { fontSize: 12, color: colors.muted },
  swatch: { width: 12, height: 12, borderRadius: 6 },
});
