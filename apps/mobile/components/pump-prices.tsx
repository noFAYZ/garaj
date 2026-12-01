import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { pumpCountriesQuery, pumpPricesQuery } from '@vehicle-os/api-client/react';
import type { PumpPrice } from '@vehicle-os/contracts';
import { NotchCard } from '@/components/bay-stage';
import { groupSurface } from '@/components/settings-kit';
import { api } from '@/lib/api';
import { DATE_LOCALE } from '@/lib/format';
import {
  changeFigure,
  gradeName,
  MAX_SHOWN,
  pumpFigure,
  pumpParts,
  setFuelChoice,
  shownGrades,
  unitName,
  useFuelChoice,
} from '@/lib/fuel-prices';
import { flagUrl } from '@/lib/locale-options';
import { PressableScale, useReduceMotion } from '@/lib/motion';
import { ListPicker } from '@/lib/pickers';
import { figure, spacing, typeScale, useTheme } from '@/lib/theme';
import { Skeleton } from '@/lib/ui';

const DAY = new Intl.DateTimeFormat(DATE_LOCALE, { day: 'numeric', month: 'short' });
/** The hero's middle pill, snug round the flag and the day side by side (user asked). */
const DISC = 100;
const DISC_TALL = 44;

/**
 * Today's pump prices as the foot of Home's hero (user asked, 2026-11-29): the hero is a notched
 * card like the vehicle tickets, and its disc — the one dark thing — holds where and when, the flag
 * over the day. Either side of it one grade on the card's own ground: the grade and unit in small
 * capitals, the figure with its unlit segments ghosted behind it, and how far it moved since the
 * last figure — down green, up red. Two at most, one each side. The disc opens the picker; the
 * source's credit lives there.
 *
 * Quiet when the feed is down: a line saying so, the hero is about the garage.
 */
export function usePumpFoot(interactive = true): {
  left: ReactNode;
  right: ReactNode;
  disc: ReactNode;
  discWidth: number;
  discHeight: number;
  said: string;
  open: () => void;
} {
  const theme = useTheme();
  const router = useRouter();
  const { country, grades } = useFuelChoice();
  const prices = useQuery({ ...pumpPricesQuery(api, country ?? ''), enabled: Boolean(country) });
  const open = () => router.push('/settings/fuel');
  const press = (child: ReactNode, end = false) => {
    const look = [
      styles.stat,
      { backgroundColor: theme.muted },
      end ? styles.edgeEnd : styles.edgeStart,
    ];
    return interactive ? (
      // The disc is the button a screen reader hears; the figures are a bigger target for a thumb.
      <PressableScale
        onPress={open}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        scaleTo={0.97}
        style={look}
      >
        {child}
      </PressableScale>
    ) : (
      <View style={look}>{child}</View>
    );
  };

  if (!country) {
    return {
      left: press(
        <Text style={[styles.hint, { color: theme.mutedForeground }]}>Today's fuel prices</Text>,
      ),
      right: press(
        <Text style={[styles.hint, styles.pick, { color: theme.primary }]}>Pick country</Text>,
        true,
      ),
      disc: <Ionicons name="flame" size={20} color={theme.background} />,
      discWidth: DISC,
      discHeight: DISC_TALL,
      said: 'Fuel prices. Pick a country',
      open,
    };
  }
  if (prices.isPending) {
    return {
      left: press(<StatSkeleton />),
      right: press(<StatSkeleton />, true),
      disc: <FlagCoin code={country} />,
      discWidth: DISC,
      discHeight: DISC_TALL,
      said: 'Fuel prices, loading',
      open,
    };
  }
  if (!prices.data) {
    return {
      left: press(
        <Text style={[styles.hint, { color: theme.mutedForeground }]}>Prices unavailable</Text>,
      ),
      right: null,
      disc: <FlagCoin code={country} />,
      discWidth: DISC,
      discHeight: DISC_TALL,
      said: 'Fuel prices unavailable. Change the country or fuels',
      open,
    };
  }

  const data = prices.data;
  const [first, second] = shownGrades(
    data.prices.map((price) => price.grade),
    grades,
  ).flatMap((grade) => data.prices.filter((price) => price.grade === grade));
  const day = DAY.format(new Date(data.fetchedAt));
  const said = [first, second]
    .filter((price): price is PumpPrice => Boolean(price))
    .map((price) => {
      const move =
        typeof price.change === 'number' && price.change !== 0
          ? `, ${price.change < 0 ? 'down' : 'up'} ${changeFigure(price.change)}`
          : '';
      return `${gradeName(price.grade, data.country)} ${pumpFigure(price.price, price.currency)} a ${unitName(price.unit)}${move}`;
    })
    .join('; ');

  return {
    left: first ? press(<PumpStat price={first} country={data.country} />) : null,
    right: second ? press(<PumpStat price={second} country={data.country} />, true) : null,
    disc: (
      <>
        <FlagCoin code={data.country} />
        <Text style={[figure, styles.day, { color: theme.background }]}>{day.toUpperCase()}</Text>
      </>
    ),
    discWidth: DISC,
    discHeight: DISC_TALL,
    said: `Fuel prices in ${data.countryName}, ${day}: ${said}. Change the country or fuels`,
    open,
  };
}

/** One grade: its name and how far it moved, then its figure and unit. */
function PumpStat({ price, country }: { price: PumpPrice; country: string }) {
  const theme = useTheme();
  const { symbol, digits } = pumpParts(price.price, price.currency);
  const change = typeof price.change === 'number' && price.change !== 0 ? price.change : null;
  const tone = change && change < 0 ? theme.success : theme.destructive;
  return (
    <>
      {/* The move rides with the grade's name, so the figure below keeps its whole width. */}
      <View style={styles.label}>
        <Text numberOfLines={1} style={[styles.grade, { color: theme.mutedForeground }]}>
          {gradeName(price.grade, country).toUpperCase()}
        </Text>
        {change ? (
          <View style={styles.move}>
            <Ionicons name={change < 0 ? 'caret-down' : 'caret-up'} size={9} color={tone} />
            <Text style={[figure, styles.moveText, { color: tone }]}>{changeFigure(change)}</Text>
          </View>
        ) : null}
      </View>
      <View style={styles.reading}>
        <Text style={[styles.symbol, { color: theme.mutedForeground }]}>{symbol}</Text>
        <View style={styles.digitsSlot}>
          {/* The board's unlit segments: every digit an 8, faint, behind the lit ones. */}
          <Text
            numberOfLines={1}
            style={[figure, styles.digits, styles.ghost, { color: theme.foreground }]}
          >
            {digits.replace(/\d/g, '8')}
          </Text>
          <Text numberOfLines={1} style={[figure, styles.digits, { color: theme.foreground }]}>
            {digits}
          </Text>
        </View>
        <Text style={[styles.unit, { color: theme.mutedForeground }]}>/{unitName(price.unit)}</Text>
      </View>
    </>
  );
}

function StatSkeleton() {
  return (
    <>
      <Skeleton width={52} height={9} />
      <Skeleton width={76} height={18} />
    </>
  );
}

/** The country's flag on a round coin, for the disc. */
function FlagCoin({ code }: { code: string }) {
  return (
    <View style={styles.coin}>
      <Image
        source={{ uri: flagUrl(code) }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        cachePolicy="disk"
      />
    </View>
  );
}

/**
 * Home's hero foot as it will read, live as the picks change: the two pills and the flag between
 * them. Not a button here — this is the page they open.
 */
export function PumpPreview() {
  const pump = usePumpFoot(false);
  return (
    <View style={{ paddingBottom: pump.discHeight / 2 }}>
      <NotchCard
        style={styles.preview}
        left={pump.left}
        right={pump.right}
        disc={pump.disc}
        discWidth={pump.discWidth}
        discHeight={pump.discHeight}
      >
        {null}
      </NotchCard>
    </View>
  );
}

/**
 * Whose prices and which fuels, for Settings and onboarding: the country as one field (the
 * phone's, until changed), then the grades as chips, each with today's price — two on.
 */
export function PumpPicker() {
  const theme = useTheme();
  const { country, grades } = useFuelChoice();
  const countries = useQuery(pumpCountriesQuery(api));
  const prices = useQuery({ ...pumpPricesQuery(api, country ?? ''), enabled: Boolean(country) });
  const [picking, setPicking] = useState(false);

  const current = countries.data?.find((option) => option.code === country);
  const name = current?.name ?? prices.data?.countryName ?? country;
  const available = current?.grades ?? prices.data?.prices.map((price) => price.grade) ?? [];
  const shown = shownGrades(available, grades);
  const toggle = (grade: string) => {
    const next = shown.includes(grade)
      ? shown.filter((on) => on !== grade)
      : [...shown, grade].slice(-MAX_SHOWN);
    // One at least: Home's foot with nothing on it is the empty state, reached by no country.
    if (next.length > 0) setFuelChoice({ grades: next });
  };

  return (
    <View style={styles.picker}>
      <PressableScale
        onPress={() => setPicking(true)}
        accessibilityRole="button"
        accessibilityLabel={name ? `Country, ${name}` : 'Pick a country'}
        accessibilityHint="Change the country"
        scaleTo={0.98}
        style={[styles.field, groupSurface(theme)]}
      >
        {country ? (
          <FlagCoin code={country} />
        ) : (
          <Ionicons name="globe-outline" size={22} color={theme.mutedForeground} />
        )}
        <Text
          numberOfLines={1}
          style={[styles.fieldText, { color: name ? theme.foreground : theme.mutedForeground }]}
        >
          {name ?? 'Pick a country'}
        </Text>
        <Ionicons name="chevron-down" size={18} color={theme.mutedForeground} />
      </PressableScale>

      {country ? (
        <View style={styles.fuels}>
          <Text style={[styles.section, { color: theme.mutedForeground }]}>PICK {MAX_SHOWN}</Text>
          {prices.isPending && countries.isPending ? (
            <Skeleton width="70%" height={38} radius={999} />
          ) : available.length > 0 ? (
            <View style={styles.chips}>
              {available.map((grade) => {
                const price = prices.data?.prices.find((one) => one.grade === grade);
                return (
                  <GradeChip
                    key={grade}
                    name={gradeName(grade, country)}
                    price={price ? pumpFigure(price.price, price.currency) : null}
                    selected={shown.includes(grade)}
                    onPress={() => toggle(grade)}
                  />
                );
              })}
            </View>
          ) : (
            <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>
              {countries.isError || prices.isError
                ? 'Prices could not be loaded.'
                : 'No prices published here yet.'}
            </Text>
          )}
        </View>
      ) : null}

      {picking ? (
        <ListPicker
          title="Country"
          value={country ?? undefined}
          options={(countries.data ?? []).map((option) => ({
            value: option.code,
            label: option.name,
            hint: option.code,
            image: flagUrl(option.code),
          }))}
          placeholder="Search countries"
          onChange={(code) => {
            if (code !== country) setFuelChoice({ country: code, grades: null });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </View>
  );
}

/** The tick's size, and the room it opens before the name. */
const TICK = 20;
const TICK_ROOM = TICK + 7;

/**
 * A grade: its name and today's price on a muted chip (user asked: chips only). On, a green duo
 * tick springs in at its start — opening its own room, turning up into place — and folds away
 * when it goes off. Under reduce motion it simply appears and goes.
 */
function GradeChip({
  name,
  price,
  selected,
  onPress,
}: {
  name: string;
  price: string | null;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const [on] = useState(() => new Animated.Value(selected ? 1 : 0));
  useEffect(() => {
    if (reduce) {
      on.setValue(selected ? 1 : 0);
      return;
    }
    // Width can't ride the native driver, so all of it runs on JS: a handful of chips, briefly.
    const animation = Animated.spring(on, {
      toValue: selected ? 1 : 0,
      useNativeDriver: false,
      speed: 18,
      bounciness: selected ? 10 : 0,
    });
    animation.start();
    return () => animation.stop();
  }, [on, selected, reduce]);

  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={price ? `${name}, ${price}` : name}
      scaleTo={0.94}
      style={[styles.gradeChip, { backgroundColor: theme.muted }]}
    >
      <Animated.View
        style={[
          styles.tickSlot,
          {
            width: on.interpolate({
              inputRange: [0, 1],
              outputRange: [0, TICK_ROOM],
              extrapolate: 'clamp',
            }),
          },
        ]}
      >
        <Animated.View
          style={[
            styles.tick,
            {
              backgroundColor: theme.success + '2E',
              opacity: on.interpolate({
                inputRange: [0, 1],
                outputRange: [0, 1],
                extrapolate: 'clamp',
              }),
              transform: [
                { scale: on.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
                { rotate: on.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }) },
              ],
            },
          ]}
        >
          <Ionicons name="checkmark" size={13} color={theme.success} />
        </Animated.View>
      </Animated.View>
      <Text
        numberOfLines={1}
        style={[
          typeScale.label,
          styles.gradeName,
          { color: selected ? theme.foreground : theme.mutedForeground },
        ]}
      >
        {name}
      </Text>
      {price ? (
        <Text style={[figure, styles.gradePrice, { color: theme.mutedForeground }]}>{price}</Text>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // A pill each, filling its side from the tiles' edge to the notch (user asked).
  stat: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',

    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 30,
  },
  // In from the card's edge as the readings' tiles above are.
  edgeStart: { marginLeft: 6 },
  edgeEnd: { marginRight: 6 },
  hint: { fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  pick: { fontWeight: '700' },
  label: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  grade: { flexShrink: 1, fontSize: 8.5, lineHeight: 11, fontWeight: '600', letterSpacing: 0.4 },
  unit: { fontSize: 10, lineHeight: 22, fontWeight: '500' },
  reading: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  symbol: { fontSize: 10, lineHeight: 22, fontWeight: '600' },
  digitsSlot: { flexShrink: 1 },
  digits: { fontSize: 18, lineHeight: 22, fontWeight: '700', letterSpacing: 0.3 },
  ghost: { position: 'absolute', left: 0, top: 0, opacity: 0.06 },
  move: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  moveText: { fontSize: 9.5, lineHeight: 12, fontWeight: '600' },
  coin: { width: 26, height: 26, borderRadius: 11, overflow: 'hidden' },
  day: { fontSize: 12, lineHeight: 15, fontWeight: '700', letterSpacing: 0 },
  preview: { paddingVertical: 10 },
  picker: { gap: spacing.lg },
  field: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: 999,
  },
  fieldText: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 21, fontWeight: '700' },
  fuels: { gap: 10 },
  section: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '700',
    letterSpacing: 0.4,
    paddingLeft: 4,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // No gap: the tick's room carries its own, so an off chip has no space before its name.
  gradeChip: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  tickSlot: { height: TICK, overflow: 'hidden' },
  tick: {
    width: TICK,
    height: TICK,
    borderRadius: TICK / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradeName: { fontWeight: '600' },
  gradePrice: { marginLeft: 6, fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
});
