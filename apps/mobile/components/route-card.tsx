import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { PlaceMap, type MapMark } from '@/components/place-map';
import { Perforation } from '@/components/timeline';
import { PressableScale } from '@/lib/motion';
import type { LngLat, MaybePinned, TripSpan } from '@/lib/places';
import { figure, radius, rimmed, useTheme } from '@/lib/theme';
import { Icon } from '@/lib/instrument';

/** "2 h 10 min", "25 min". */
function driveTime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

/**
 * Where an entry happened, as a ticket like the logbook's trips (user, 2026-12-01: "more modern and
 * creative and similar to other designs we did"): the map as its head once there is something on
 * it — the road in copper, how far and how long over its corner — torn along a perforation from
 * the stub, where the trip lies on its side: the start at the left behind a copper dot, the end at
 * the right before an ink square, dashes between and the swap key riding them. Each end is a press
 * away from the place picker. An entry that is not a trip has one stop: Where.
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
  stops: readonly RouteStop[];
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

  const from = stops.find((stop) => stop.key === 'from');
  const to = stops.find((stop) => stop.key === 'to');

  return (
    <View style={[styles.card, { backgroundColor: theme.muted }]}>
      {shown ? (
        <>
          <View>
            <PlaceMap marks={marks} path={path} style={[styles.map, { height: mapHeight }]} />
            {far ? (
              <View
                style={[styles.badge, { backgroundColor: theme.popover }, rimmed(theme)]}
                accessible
                accessibilityLabel={`${far} ${unit}${how ? `, ${how}` : ''}`}
              >
                <Icon name="navigate" size={12} color={theme.primary} />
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
          {/* The map is the ticket's head; the stops its stub, torn off along the dots. */}
          <Perforation ground={theme.popover} />
        </>
      ) : null}

      {from && to ? (
        /*
         * A journey laid on its side, as the logbook's trip tickets draw it: the start at the left
         * with its copper dot, the end at the right with its ink square, dashes between and the
         * swap key on them. Each half opens the place picker for its end.
         */
        <View style={styles.journey}>
          <Stop stop={from} side="from" onPick={onPick} />
          <View style={styles.connector}>
            <Svg style={styles.dashes} width={CONNECTOR} height={STOP_DOT}>
              <Line
                x1={0}
                x2={CONNECTOR}
                y1={STOP_DOT / 2}
                y2={STOP_DOT / 2}
                stroke={theme.borderStrong}
                strokeWidth={1.5}
                strokeDasharray="3 4"
              />
            </Svg>
            {onSwap ? (
              <PressableScale
                onPress={onSwap}
                accessibilityRole="button"
                accessibilityLabel="Swap From and To"
                hitSlop={8}
                scaleTo={0.9}
                style={[styles.swap, { backgroundColor: theme.popover }, rimmed(theme)]}
              >
                {/* The vertical swap on its side: the ends sit left and right now. */}
                <View style={styles.sideways}>
                  <Icon name="swap-vertical" size={14} color={theme.foreground} />
                </View>
              </PressableScale>
            ) : null}
          </View>
          <Stop stop={to} side="to" onPick={onPick} />
        </View>
      ) : (
        stops.map((stop) => <Stop key={stop.key} stop={stop} side="where" onPick={onPick} />)
      )}
    </View>
  );
}

type RouteStop = {
  readonly key: 'from' | 'to' | 'where';
  readonly label: string;
  readonly empty: string;
  readonly place: MaybePinned | null;
};

/** The dot (or square) of a stop, as the journey's ends wear it. */
const STOP_DOT = 10;
/** The dashes between the ends, the swap key on them. */
const CONNECTOR = 56;

/**
 * One stop, pressed to pick its place: its word small over its name — the start's at the left
 * behind a copper dot, the end's at the right before an ink square; a single Where runs the
 * width, its search key at the end.
 */
function Stop({
  stop,
  side,
  onPick,
}: {
  stop: RouteStop;
  side: 'from' | 'to' | 'where';
  onPick: (key: 'from' | 'to' | 'where') => void;
}) {
  const theme = useTheme();
  const end = side === 'to';
  const pinned = stop.place?.latitude !== undefined;
  const mark = (
    <View
      style={[
        styles.stopDot,
        end
          ? { backgroundColor: theme.foreground, borderRadius: 2.5 }
          : { backgroundColor: theme.primary },
      ]}
    />
  );
  return (
    <PressableScale
      onPress={() => onPick(stop.key)}
      accessibilityRole="button"
      accessibilityLabel={`${stop.label}: ${stop.place?.name ?? stop.empty}. Change`}
      scaleTo={0.97}
      style={[styles.stop, side === 'where' ? styles.where : null, end ? styles.stopEnd : null]}
    >
      <Text style={[styles.label, { color: theme.mutedForeground }]}>{stop.label}</Text>
      <View style={[styles.stopLine, end ? styles.stopLineEnd : null]}>
        {end ? null : mark}
        <Text
          numberOfLines={1}
          style={[
            styles.name,
            side === 'where' ? styles.whereName : null,
            { color: stop.place ? theme.foreground : theme.placeholder },
          ]}
        >
          {stop.place?.name ?? stop.empty}
        </Text>
        {end ? mark : null}
        {side === 'where' ? (
          <Icon
            name={pinned ? 'location' : 'search'}
            size={16}
            color={pinned ? theme.primary : theme.mutedForeground}
          />
        ) : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.xl, borderCurve: 'continuous', overflow: 'hidden' },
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
  journey: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
  },
  // The dashes between the ends, on the names' line, the swap key riding them.
  connector: { width: CONNECTOR, height: 20, alignItems: 'center', justifyContent: 'center' },
  dashes: { position: 'absolute', left: 0, top: (20 - STOP_DOT) / 2 },
  sideways: { transform: [{ rotate: '90deg' }] },
  swap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stop: { flex: 1, minWidth: 0, gap: 3 },
  stopEnd: { alignItems: 'flex-end' },
  where: { paddingHorizontal: 14, paddingVertical: 12 },
  stopLine: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 20 },
  stopLineEnd: { justifyContent: 'flex-end' },
  stopDot: { width: STOP_DOT, height: STOP_DOT, borderRadius: STOP_DOT / 2 },
  label: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  whereName: { flex: 1 },
  name: { flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: '600', letterSpacing: -0.2 },
});
