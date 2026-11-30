import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { PlaceMap, type MapMark } from '@/components/place-map';
import { PressableScale } from '@/lib/motion';
import type { LngLat, MaybePinned, TripSpan } from '@/lib/places';
import { figure, radius, rimmed, spacing, useTheme } from '@/lib/theme';

/** "2 h 10 min", "25 min". */
function driveTime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

/**
 * Where an entry happened, as one card (user, 2026-12-01: "make the map and to and from …
 * beautiful and modern"): the map across its top once there is something on it — the road in
 * copper, how far and how long laid over its corner — and under it the stops as a journey, a
 * copper dot for the start, a dashed line down to the ink dot of the end, each a press away from
 * the place picker, with a key to swap them. An entry that is not a trip has one stop: Where.
 */
export function RouteCard({
  stops,
  marks,
  path,
  span,
  tracked = false,
  unit,
  perUnit,
  onPick,
  onSwap,
}: {
  stops: readonly {
    readonly key: 'from' | 'to' | 'where';
    readonly label: string;
    readonly empty: string;
    readonly place: MaybePinned | null;
  }[];
  marks: readonly MapMark[];
  path: readonly LngLat[];
  /** How far between the ends, when it is known: by road, straight, or tracked. */
  span: TripSpan | null;
  /** The trace came from GPS: the figure is what was driven. */
  tracked?: boolean;
  unit: string;
  perUnit: number;
  onPick: (key: 'from' | 'to' | 'where') => void;
  onSwap?: () => void;
}) {
  const theme = useTheme();
  // The map takes what the phone can spare, so the dialog fits without scrolling.
  const { height } = useWindowDimensions();
  const mapHeight = height >= 800 ? 150 : height >= 700 ? 124 : 100;
  const shown = marks.length > 0 || path.length > 1;
  const far = span ? (span.meters / perUnit).toFixed(span.meters / perUnit < 10 ? 1 : 0) : null;
  const how = tracked
    ? 'tracked'
    : span?.seconds !== undefined
      ? driveTime(span.seconds)
      : span
        ? 'straight line'
        : null;

  return (
    <View style={[styles.card, { backgroundColor: theme.muted }]}>
      {shown ? (
        <View>
          <PlaceMap marks={marks} path={path} style={[styles.map, { height: mapHeight }]} />
          {far ? (
            <View
              style={[styles.badge, { backgroundColor: theme.popover }, rimmed(theme)]}
              accessible
              accessibilityLabel={`${far} ${unit}${how ? `, ${how}` : ''}`}
            >
              <Ionicons name="navigate" size={12} color={theme.primary} />
              <Text style={[figure, styles.badgeFigure, { color: theme.foreground }]}>
                {Number(far).toLocaleString()}
                <Text
                  style={[styles.badgeUnit, { color: theme.mutedForeground }]}
                >{` ${unit}`}</Text>
              </Text>
              {how ? (
                <Text
                  style={[styles.badgeHow, { color: theme.mutedForeground }]}
                >{`· ${how}`}</Text>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      <View style={styles.stops}>
        {stops.map((stop, index) => {
          const last = index === stops.length - 1;
          const tone = stop.key === 'to' ? theme.foreground : theme.primary;
          const pinned = stop.place?.latitude !== undefined;
          return (
            <PressableScale
              key={stop.key}
              onPress={() => onPick(stop.key)}
              accessibilityRole="button"
              accessibilityLabel={`${stop.label}: ${stop.place?.name ?? stop.empty}. Change`}
              scaleTo={0.99}
              style={styles.stop}
            >
              {/* The journey's rail: a dot per stop, dashes between. */}
              <View style={styles.rail}>
                <View
                  style={[
                    styles.dot,
                    stop.key === 'to'
                      ? { backgroundColor: tone, borderRadius: 3 }
                      : { backgroundColor: tone },
                    { borderColor: theme.cardRaised },
                  ]}
                />
                {!last ? <View style={[styles.dash, { borderColor: theme.borderStrong }]} /> : null}
              </View>
              <View style={styles.words}>
                <Text style={[styles.label, { color: theme.mutedForeground }]}>{stop.label}</Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.name,
                    { color: stop.place ? theme.foreground : theme.placeholder },
                  ]}
                >
                  {stop.place?.name ?? stop.empty}
                </Text>
              </View>
              <Ionicons
                name={pinned ? 'location' : 'search'}
                size={16}
                color={pinned ? theme.primary : theme.mutedForeground}
              />
            </PressableScale>
          );
        })}
        {onSwap && stops.length === 2 ? (
          <PressableScale
            onPress={onSwap}
            accessibilityRole="button"
            accessibilityLabel="Swap From and To"
            hitSlop={6}
            scaleTo={0.9}
            style={[styles.swap, { backgroundColor: theme.cardRaised }, rimmed(theme)]}
          >
            <Ionicons name="swap-vertical" size={16} color={theme.foreground} />
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

const STOP = 44;

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, overflow: 'hidden' },
  map: { borderRadius: 0 },
  badge: {
    position: 'absolute',
    left: 10,
    bottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
  },
  badgeFigure: { fontSize: 13.5, lineHeight: 17, fontWeight: '700' },
  badgeUnit: { fontSize: 11.5, fontWeight: '600' },
  badgeHow: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  stops: { paddingVertical: 4, paddingLeft: 14, paddingRight: 14 },
  stop: { height: STOP, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rail: { width: 14, height: STOP, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 3 },
  // From the dot's middle to the next row's, behind both.
  dash: {
    position: 'absolute',
    top: STOP / 2 + 9,
    height: STOP - 18,
    borderLeftWidth: 2,
    borderStyle: 'dashed',
  },
  words: { flex: 1, minWidth: 0, gap: 1, paddingRight: spacing.xl },
  label: { fontSize: 10.5, lineHeight: 13, fontWeight: '600' },
  name: { fontSize: 15, lineHeight: 19, fontWeight: '600', letterSpacing: -0.2 },
  swap: {
    position: 'absolute',
    right: 44,
    top: 4 + STOP - 16,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
