import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Animated, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Vehicle } from '@vehicle-os/contracts';
import {
  BayStage,
  Floor,
  Room,
  TICKET_DROP,
  TICKET_PAD,
  VehicleTicket,
} from '@/components/bay-stage';
import { kindOf } from '@/components/vehicle-hero';
import { formatMoney, humanise, spentFigure } from '@/lib/format';
import { SectionLink } from '@/lib/instrument';
import { Pulse } from '@/lib/motion';
import {
  figure,
  radius,
  rimmed,
  spacing,
  typeScale,
  useTheme,
  type Theme,
  leaf,
} from '@/lib/theme';
import { Button, Skeleton } from '@/lib/ui';

type Money = { amountMinor: number; currency: string };

/** What a vehicle is waiting on: things late and things coming, from the home's one list. */
export type BayFlag = { late: number; soon: number };

const PAGE = spacing.lg;
const GAP = spacing.md;
/** How much of the next bay shows at the edge: enough to say there is one. */
const PEEK = 26;
/** The stage's height, for its width: room for a car side-on, the length of the card. */
const STAGE = 0.46;
/** The empty bay's padding round its stage. */
const BEZEL = 6;

/**
 * The person's vehicles, one card each — the home screen's hero. A card is the vehicle's ticket
 * (`VehicleTicketCard`), as on the Vehicles tab.
 *
 * Swiped, the cards slide past on a snap: a cutout drives in a little faster than its card, a
 * photo drifts slower behind its frame.
 */
export function Showroom({
  vehicles,
  spent,
  flags,
}: {
  vehicles: readonly Vehicle[];
  spent: ReadonlyMap<string, Money | null | undefined>;
  flags: ReadonlyMap<string, BayFlag>;
}) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const count = vehicles.length;
  const cardWidth = width - PAGE * 2 - (count > 1 ? PEEK : 0);
  const snap = cardWidth + GAP;
  const [x] = useState(() => new Animated.Value(0));
  const onScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x } } }], {
        useNativeDriver: true,
      }),
    [x],
  );

  return (
    <View style={{ gap: spacing.md }}>
      <Animated.ScrollView
        horizontal
        onScroll={onScroll}
        scrollEventThrottle={16}
        scrollEnabled={count > 1}
        showsHorizontalScrollIndicator={false}
        snapToInterval={snap}
        decelerationRate="fast"
        disableIntervalMomentum
        // The rail clips what overflows it, so it is padded below for the key under each card.
        style={{ marginHorizontal: -PAGE }}
        contentContainerStyle={[
          styles.rail,
          // Room after the last card, so it lands where every other one does.
          count > 1 ? { paddingRight: PAGE + PEEK } : null,
        ]}
      >
        {vehicles.map((vehicle, index) => (
          <Bay
            key={vehicle.id}
            vehicle={vehicle}
            index={index}
            width={cardWidth}
            x={x}
            snap={snap}
            spent={spent.get(vehicle.id)}
            flag={flags.get(vehicle.id)}
          />
        ))}
      </Animated.ScrollView>

      {count > 1 ? (
        <View style={styles.seeAll}>
          <SectionLink label="See all" onPress={() => router.push('/vehicles')} />
        </View>
      ) : null}
    </View>
  );
}

/** One vehicle on its ticket, riding the swipe. */
function Bay({
  vehicle,
  index,
  width,
  x,
  snap,
  spent,
  flag,
}: {
  vehicle: Vehicle;
  index: number;
  width: number;
  x: Animated.Value;
  snap: number;
  spent: Money | null | undefined;
  flag: BayFlag | undefined;
}) {
  // This card's place in the swipe: 1 in front, 0 a whole card away either side.
  const range = [(index - 1) * snap, index * snap, (index + 1) * snap];
  const focus = x.interpolate({ inputRange: range, outputRange: [0, 1, 0], extrapolate: 'clamp' });
  const scale = focus.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] });
  // A cutout drives in faster than its card; a photo drifts slower than its frame.
  const drive = x.interpolate({
    inputRange: range,
    outputRange: [snap * 0.32, 0, -snap * 0.32],
    extrapolate: 'clamp',
  });
  const drift = x.interpolate({
    inputRange: range,
    outputRange: [-width * 0.12, 0, width * 0.12],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View style={{ width, transform: [{ scale }] }}>
      <VehicleTicketCard
        vehicle={vehicle}
        width={width}
        spent={spent}
        flag={flag}
        drive={drive}
        drift={drift}
      />
    </Animated.View>
  );
}

/**
 * A vehicle on its ticket (`VehicleTicket`), on Home's showroom and the Vehicles tab: its badge
 * and name, the heart, the vehicle on the card, its reading on a chip and what it has cost to run
 * as the figure, both quiet. The whole card opens it.
 *
 * On the stage: a status that is not Active on the left; on the right what it is waiting on
 * (`flag`), else `note` — the garage, on a list that mixes garages.
 */
export function VehicleTicketCard({
  vehicle,
  width,
  spent,
  flag,
  note,
  drive,
  drift,
}: {
  vehicle: Vehicle;
  width: number;
  /** Running spend: `undefined` while it loads, `null` when it could not be had. */
  spent: Money | null | undefined;
  flag?: BayFlag;
  note?: string;
  drive?: Animated.AnimatedInterpolation<number>;
  drift?: Animated.AnimatedInterpolation<number>;
}) {
  const theme = useTheme();
  const router = useRouter();
  const stage = width - TICKET_PAD * 2;
  const photo = vehicle.primaryPhoto?.thumbnailUrl ? vehicle.primaryPhoto : null;
  const unit = vehicle.odometerUnit === 'MI' ? 'mi' : 'km';
  const reading = vehicle.currentOdometer;
  const kind = kindOf(vehicle) || humanise(vehicle.vehicleType);
  const needs = flag ? flag.late + flag.soon : 0;
  const mark = [styles.mark, { backgroundColor: `${theme.background}CC` }];

  return (
    <VehicleTicket
      vehicleId={vehicle.id}
      title={vehicle.displayName}
      coin={vehicle.make}
      onPress={() => router.push({ pathname: '/vehicle/[id]', params: { id: vehicle.id } })}
      accessibilityLabel={[
        vehicle.displayName,
        kind,
        note,
        reading !== null ? `${Math.round(reading).toLocaleString()} ${unit}` : null,
        spent ? `spent ${formatMoney(spent, true)}` : null,
        needs ? `${needs} ${needs === 1 ? 'thing needs' : 'things need'} you` : null,
        vehicle.status !== 'ACTIVE' ? humanise(vehicle.status) : null,
      ]
        .filter(Boolean)
        .join(', ')}
      stage={
        <BayStage
          id={vehicle.id}
          photo={photo}
          make={vehicle.make}
          vehicleType={vehicle.vehicleType}
          width={stage}
          height={Math.round(stage * STAGE)}
          drive={drive}
          drift={drift}
          plain
          style={leaf('lg', TICKET_PAD)}
        >
          <View style={styles.marks}>
            {vehicle.status !== 'ACTIVE' ? (
              <View style={mark}>
                <Text
                  style={[
                    typeScale.overline,
                    { fontSize: 10, letterSpacing: 0.4, color: theme.mutedForeground },
                  ]}
                >
                  {humanise(vehicle.status)}
                </Text>
              </View>
            ) : (
              <View />
            )}
            {flag && needs > 0 ? (
              <View style={mark}>
                {flag.late > 0 ? (
                  <Pulse color={theme.destructive} size={7} />
                ) : (
                  <View style={[styles.dot, { backgroundColor: theme.warning }]} />
                )}
                <Text style={[typeScale.caption, styles.markText, { color: theme.foreground }]}>
                  {flag.late > 0
                    ? `${needs} need${needs === 1 ? 's' : ''} you`
                    : `${needs} due soon`}
                </Text>
              </View>
            ) : note ? (
              <View style={mark}>
                <Text
                  numberOfLines={1}
                  style={[typeScale.caption, styles.markText, { color: theme.mutedForeground }]}
                >
                  {note}
                </Text>
              </View>
            ) : null}
          </View>
        </BayStage>
      }
      // The reading on its chip, an icon saying which it is; the spend is the card's one figure.
      chips={
        <View style={[styles.chip, { backgroundColor: theme.muted }]}>
          <Ionicons name="speedometer-outline" size={13} color={theme.mutedForeground} />
          <Text
            numberOfLines={1}
            style={[figure, styles.chipValue, { color: theme.mutedForeground }]}
          >
            {reading !== null ? Math.round(reading).toLocaleString() : '—'}
          </Text>
          {reading !== null ? (
            <Text style={[styles.chipUnit, { color: theme.mutedForeground }]}>{unit}</Text>
          ) : null}
        </View>
      }
      value={
        spent === undefined ? (
          <Skeleton width={64} height={16} />
        ) : (
          <View style={styles.spendLine}>
            <Ionicons name="wallet-outline" size={15} color={theme.mutedForeground} />
            <Text
              numberOfLines={1}
              style={[figure, styles.spend, { color: theme.mutedForeground }]}
            >
              {spent ? spentFigure(spent) : '—'}
            </Text>
          </View>
        )
      }
    />
  );
}

/** A ticket before its vehicle arrives. */
export function VehicleTicketSkeleton({ width }: { width: number }) {
  const stage = width - TICKET_PAD * 2;
  return (
    <VehicleTicket
      stage={<Skeleton height={Math.round(stage * STAGE)} style={leaf('lg', TICKET_PAD)} />}
      chips={<Skeleton width={84} height={28} radius={radius.sm} />}
      value={<Skeleton width={64} height={16} />}
    />
  );
}

/**
 * A bay with nothing in it yet: the same room with the light on, the painted lines waiting, and
 * the one way to fill it.
 */
export function EmptyBay({ onAdd }: { onAdd: () => void }) {
  const theme = useTheme();
  const { width: screen } = useWindowDimensions();
  const width = screen - PAGE * 2 - BEZEL * 2;
  const height = Math.round(width * STAGE);
  return (
    <View style={[styles.card, bayCard(theme)]}>
      <View
        style={[styles.stage, { height, backgroundColor: theme.cardRaised }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Room id="empty" width={width} height={height} lit={1} />
        <Floor id="empty" width={width} height={height} number={1} />
      </View>
      <View style={[styles.info, styles.emptyInfo]}>
        <Text style={[typeScale.title, { color: theme.foreground, textAlign: 'center' }]}>
          An empty bay
        </Text>
        <Text
          style={[
            typeScale.label,
            { fontWeight: '400', color: theme.mutedForeground, textAlign: 'center' },
          ]}
        >
          Add a car, motorcycle, bicycle, boat — anything with a story worth keeping.
        </Text>
        <View style={{ marginTop: spacing.sm }}>
          <Button label="Add" icon="add" variant="primary" onPress={onAdd} />
        </View>
      </View>
    </View>
  );
}

/** The showroom before the vehicles arrive: one bay's shape, waiting. */
export function ShowroomSkeleton() {
  const { width } = useWindowDimensions();
  return <VehicleTicketSkeleton width={width - PAGE * 2} />;
}

/**
 * A bay's card — and Home's other solid cards. On the white day page it is a white card lifted by a
 * soft, wide shadow and a hairline, not a tinted box; in the dark it stays the resting card with
 * the lit rim.
 */
export const bayCard = (theme: Theme) =>
  theme.dark
    ? { backgroundColor: theme.card, ...rimmed(theme) }
    : {
        backgroundColor: theme.cardRaised,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.hairline,
      };

const styles = StyleSheet.create({
  rail: { gap: GAP, paddingHorizontal: PAGE, paddingBottom: TICKET_DROP },
  card: { ...leaf('lg'), padding: BEZEL, gap: 2 },
  // The card's leaf less its bezel: the stage's corners run with the card's.
  stage: { ...leaf('lg', BEZEL), overflow: 'hidden' },
  marks: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  mark: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  markText: { fontWeight: '600' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  info: { paddingHorizontal: 10, paddingTop: 10, paddingBottom: 6, gap: 10 },
  emptyInfo: {
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    paddingBottom: 14,
  },
  chip: {
    flexShrink: 1,
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    borderRadius: radius.sm,
  },
  chipValue: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  chipUnit: { fontSize: 10.5, lineHeight: 16, fontWeight: '500' },
  // An icon says what the figure is, as on the reading's chip.
  spendLine: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  spend: { flexShrink: 1, fontSize: 17, lineHeight: 22, fontWeight: '700' },
  seeAll: { alignItems: 'flex-end' },
});
