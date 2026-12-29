import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

export function Progress({ done, of, color }: { done: number; of: number; color: string }) {
  const share = of > 0 ? Math.min(1, done / of) : 0;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${Math.round(share * 100)}%`, backgroundColor: color }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
});
