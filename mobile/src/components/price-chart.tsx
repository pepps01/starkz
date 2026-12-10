import { useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';

import { F } from '@/constants/theme';
import { makeStyles, useTheme } from '@/lib/theme';
import type { PricePoint } from '@/lib/markets';
import { T } from './ui';

const RANGES = [
  { key: '1D', seconds: 86_400 },
  { key: '1W', seconds: 7 * 86_400 },
  { key: '1M', seconds: 30 * 86_400 },
  { key: 'All', seconds: Infinity },
] as const;
type RangeKey = (typeof RANGES)[number]['key'];

const HEIGHT = 130;

export function PriceChart({ history, horizontalPadding = 20 }: { history: PricePoint[]; horizontalPadding?: number }) {
  const { C } = useTheme();
  const styles = useStyles();
  const { width: screen } = useWindowDimensions();
  const width = Math.min(screen, 640) - horizontalPadding * 2;
  const [range, setRange] = useState<RangeKey>('1M');

  const points = useMemo(() => {
    const end = history.at(-1)?.time ?? 0;
    const span = RANGES.find((r) => r.key === range)!.seconds;
    const pts = history.filter((p) => end - p.time <= span);
    if (pts.length < 2) return '';
    const lo = Math.min(...pts.map((p) => p.pct)) - 2;
    const hi = Math.max(...pts.map((p) => p.pct)) + 2;
    const t0 = pts[0].time;
    const t1 = pts.at(-1)!.time;
    return pts
      .map((p) => {
        const x = ((p.time - t0) / (t1 - t0)) * width;
        const y = HEIGHT - ((p.pct - lo) / (hi - lo)) * HEIGHT;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [history, range, width]);

  return (
    <View style={{ gap: 12 }}>
      <View accessible accessibilityRole="image" accessibilityLabel={`Yes probability chart, ${range} range`}>
        <Svg width={width} height={HEIGHT}>
          <Line x1={0} x2={width} y1={HEIGHT / 3} y2={HEIGHT / 3} stroke={C.lineSoft} strokeWidth={1} />
          <Line x1={0} x2={width} y1={(HEIGHT * 2) / 3} y2={(HEIGHT * 2) / 3} stroke={C.lineSoft} strokeWidth={1} />
          <Polyline points={points} fill="none" stroke={C.yes} strokeWidth={2.5} strokeLinejoin="round" />
        </Svg>
      </View>
      <View style={styles.ranges} accessibilityRole="tablist">
        {RANGES.map((r) => {
          const active = r.key === range;
          return (
            <Pressable
              key={r.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setRange(r.key)}
              style={[styles.range, active && styles.rangeActive]}
            >
              <T style={[styles.rangeText, active && { color: C.ink, fontFamily: F.semibold }]}>{r.key}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = makeStyles((C) => ({
  ranges: { flexDirection: 'row', gap: 4, backgroundColor: C.canvas, padding: 3, borderRadius: 10 },
  range: { flex: 1, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  rangeActive: { backgroundColor: C.surface },
  rangeText: { color: C.muted, fontSize: 13 },
}));
