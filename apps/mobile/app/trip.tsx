import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { vehicleQuery } from '@vehicle-os/api-client/react';
import { PlaceMap, type MapMark } from '@/components/place-map';
import { openAdd } from '@/lib/add-request';
import { api } from '@/lib/api';
import { useDiscardGuard } from '@/lib/discard';
import { PressableScale, useNow } from '@/lib/motion';
import {
  metersBetween,
  nameOf,
  nearby,
  thinPath,
  watchFixes,
  type LngLat,
  type Place,
} from '@/lib/places';
import { figure, lift, radius, rimmed, spacing, typeScale, useTheme } from '@/lib/theme';
import { Button } from '@/lib/ui';
import { useUnitsFor } from '@/lib/vehicle-units';
import { Icon } from '@/lib/instrument';
import { useLocalQuery } from '@/lib/local-query';

const KEEP_AWAKE = 'trip';
/** A fix rougher than this draws zigzags: kept out of the trace and the distance. */
const ROUGH_M = 40;
/** Steps shorter than this are GPS jitter at a standstill, not driving. */
const MIN_STEP_M = 8;

/**
 * A trip recorded live by GPS (user, 2026-12-01): Start, drive, Finish. The map follows the car
 * and draws the road behind it in copper; under it, how far, how long and how fast on average. On
 * Finish the two ends are named and the Log dialog opens on the trip — the distance, From and To,
 * and the trace — to choose a purpose and save. Foreground only: the screen stays on while it
 * records (lib/places has the ceiling). Where the binary has no map (Expo Go), it still records.
 */
export default function TripScreen() {
  const { vehicleId } = useLocalSearchParams<{ vehicleId?: string }>();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const vehicle = useLocalQuery({
    ...vehicleQuery(api, vehicleId ?? ''),
    enabled: Boolean(vehicleId),
  });
  const { odometerUnit } = useUnitsFor(vehicle.data);
  const unit = odometerUnit === 'MI' ? 'mi' : 'km';
  const perUnit = odometerUnit === 'MI' ? 1609.344 : 1000;

  const [phase, setPhase] = useState<'ready' | 'recording' | 'finishing'>('ready');
  const [path, setPath] = useState<LngLat[]>([]);
  const [meters, setMeters] = useState(0);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [seed, setSeed] = useState<LngLat | null>(null);
  const trace = useRef<LngLat[]>([]);
  const total = useRef(0);
  const stop = useRef<(() => void) | null>(null);
  const start = useRef<Promise<Place | null> | null>(null);
  const now = useNow(1000);
  const release = useDiscardGuard(phase === 'recording' && path.length > 0);

  // Somewhere to show before the first fix: where the phone last was, if location is allowed.
  useEffect(() => {
    void nearby().then((point) => point && setSeed([point.longitude, point.latitude]));
    return () => {
      stop.current?.();
      void deactivateKeepAwake(KEEP_AWAKE);
    };
  }, []);

  const record = async () => {
    setProblem(null);
    try {
      stop.current = await watchFixes(({ point, accuracy: within }) => {
        setAccuracy(within);
        if (within !== null && within > ROUGH_M) return;
        const last = trace.current.at(-1);
        if (!last) {
          trace.current = [point];
          start.current = nameOf({ latitude: point[1], longitude: point[0] });
        } else {
          const step = metersBetween(last, point);
          if (step < MIN_STEP_M) return;
          trace.current = [...trace.current, point];
          total.current += step;
        }
        setPath(trace.current);
        setMeters(total.current);
      });
      void activateKeepAwakeAsync(KEEP_AWAKE);
      setStartedAt(Date.now());
      setPhase('recording');
    } catch (error) {
      setProblem((error as Error).message);
    }
  };

  const finish = async () => {
    stop.current?.();
    stop.current = null;
    void deactivateKeepAwake(KEEP_AWAKE);
    setPhase('finishing');
    const end = trace.current.at(-1);
    const [from, to] = await Promise.all([
      start.current ?? Promise.resolve(null),
      end ? nameOf({ latitude: end[1], longitude: end[0] }) : Promise.resolve(null),
    ]);
    release();
    router.back();
    // The Log dialog, on the trip: under this screen, the drawer that takes it is mounted.
    openAdd({
      ...(vehicleId ? { vehicleId } : {}),
      kind: 'TRIP',
      trip: { meters: total.current, from, to, path: thinPath(trace.current) },
    });
  };

  const seconds = startedAt ? Math.max(0, Math.round((now.getTime() - startedAt) / 1000)) : 0;
  const clock = `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  const speed = seconds > 10 ? meters / perUnit / (seconds / 3600) : 0;
  const first = path[0];
  const last = path.at(-1);
  const marks: MapMark[] = first
    ? [
        { point: first, tone: 'start' },
        ...(last && path.length > 1 ? [{ point: last, tone: 'here' as const }] : []),
      ]
    : seed
      ? [{ point: seed, tone: 'here' }]
      : [];
  const status =
    phase === 'ready'
      ? 'Press Start when you set off'
      : phase === 'finishing'
        ? 'Naming where it started and ended…'
        : path.length === 0
          ? 'Waiting for GPS…'
          : accuracy !== null
            ? `Recording · GPS ±${Math.round(accuracy)} m`
            : 'Recording';

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <PlaceMap marks={marks} path={path} follow interactive style={styles.map} />

      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
        <PressableScale
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={8}
          scaleTo={0.9}
          style={[styles.round, { backgroundColor: theme.popover }, rimmed(theme), lift(theme)]}
        >
          <Icon name="close" size={20} color={theme.foreground} />
        </PressableScale>
        <View
          style={[styles.title, { backgroundColor: theme.popover }, rimmed(theme), lift(theme)]}
        >
          <Text numberOfLines={1} style={[styles.titleText, { color: theme.foreground }]}>
            {vehicle.data?.displayName ?? 'Trip'}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.card,
          { backgroundColor: theme.popover, paddingBottom: insets.bottom + spacing.lg },
          rimmed(theme),
          lift(theme),
        ]}
      >
        <View style={styles.readings}>
          <Reading
            value={(meters / perUnit).toFixed(meters / perUnit < 100 ? 2 : 1)}
            unit={unit}
            label="Distance"
            big
          />
          <Reading value={clock} label="Time" />
          <Reading value={speed ? speed.toFixed(0) : '—'} unit={`${unit}/h`} label="Average" />
        </View>
        <Text
          accessibilityLiveRegion="polite"
          style={[typeScale.caption, styles.status, { color: theme.mutedForeground }]}
        >
          {status}
        </Text>
        {problem ? (
          <Text accessibilityRole="alert" style={[typeScale.caption, { color: theme.destructive }]}>
            {problem}
          </Text>
        ) : null}
        {phase === 'ready' ? (
          <Button
            label="Start"
            icon="navigate"
            variant="primary"
            size="lg"
            pill
            onPress={() => void record()}
          />
        ) : (
          <Button
            label="Finish and log"
            icon="flag"
            variant="primary"
            size="lg"
            pill
            loading={phase === 'finishing'}
            onPress={() => void finish()}
          />
        )}
      </View>
    </View>
  );
}

/** A figure with its unit and a small label under it. */
function Reading({
  value,
  unit,
  label,
  big = false,
}: {
  value: string;
  unit?: string;
  label: string;
  big?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.reading, big ? styles.readingBig : null]}>
      <Text
        numberOfLines={1}
        style={[figure, big ? styles.bigFigure : styles.figure, { color: theme.foreground }]}
      >
        {value}
        {unit ? (
          <Text style={[styles.unit, { color: theme.mutedForeground }]}>{` ${unit}`}</Text>
        ) : null}
      </Text>
      <Text style={[styles.label, { color: theme.mutedForeground }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  map: { ...StyleSheet.absoluteFill, height: undefined, borderRadius: 0 },
  top: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flexShrink: 1,
    height: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    borderRadius: 22,
  },
  titleText: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  card: {
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    bottom: spacing.md,
    borderRadius: radius.xxxl + 4,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  readings: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md },
  reading: { gap: 2 },
  readingBig: { flex: 1 },
  figure: { fontSize: 18, lineHeight: 24, fontWeight: '700' },
  bigFigure: { fontSize: 34, lineHeight: 40, fontWeight: '700', letterSpacing: -0.5 },
  unit: { fontSize: 13, fontWeight: '600' },
  label: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  status: { marginTop: -spacing.xs },
});
