import { useQuery } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image as Picture,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import type { Dashboard, Garage, Vehicle } from '@vehicle-os/contracts';
import { PLAN_NAMES, type DocumentType } from '@vehicle-os/domain';
import { dashboardQuery, garagesQuery, vehiclesQuery } from '@vehicle-os/api-client/react';
import { dueGauge, groupByMonth, spanOfDays } from '@vehicle-os/ui';
import logoTextLight from '@/assets/logo-text-light.png';
import logoText from '@/assets/logo-text.png';
import { BrandLogo } from '@/components/brand-logo';
import { useDockSpace } from '@/components/dock';
import { NotificationBell } from '@/components/notification-bell';
import { NotchCard } from '@/components/bay-stage';
import { usePumpFoot } from '@/components/pump-prices';
import { photoKey, RemoteImage } from '@/components/remote-image';
import { bayCard, EmptyBay, Showroom, ShowroomSkeleton, type BayFlag } from '@/components/showroom';
import { entryTitle, LedgerMonth, LedgerRow } from '@/components/timeline';
import { useSpent, vehicleIcon } from '@/components/vehicle-card';
import { openAdd, type AddRequest } from '@/lib/add-request';
import { markSetupOffered, wasSetupOffered } from '@/lib/onboarding';
import { api } from '@/lib/api';
import { jobEmoji } from '@/lib/emoji';
import { climb, ledgerDate, spanOf, type SpendRange } from '@/lib/ledger';
import {
  compactMoney,
  DATE_LOCALE,
  formatDistance,
  formatMoney,
  humanise,
  pad,
  readableComponent,
} from '@/lib/format';
import { ease, Gauge, PressableScale, Rise, useReduceMotion, useScrollY } from '@/lib/motion';
import { figure, spacing, typeScale, useTheme, leaf } from '@/lib/theme';
import { Dropdown, type Anchor } from '@/lib/pickers';
import { Button, Empty, Face, Skeleton } from '@/lib/ui';
import { usePlan } from '@/lib/upgrade';
import { useProfile } from '@/lib/vehicle-units';
import { Glyph, Icon, type IconName } from '@/lib/instrument';

const PAGE = spacing.lg;
/** Small capitals on Home, set close (user asked): the type scale's overline tracks them wide. */
const TIGHT = 0.4;

/** Pull to rev: iOS overscrolls past the top, so the pull can drive a tachometer. */
const REV = Platform.OS === 'ios';
/** How far a pull goes to put the needle on the stop — about where iOS starts refreshing. */
const REV_FULL = 120;
const REV_SIZE = 92;

/**
 * The garage right now (PRD §25), opened like one: the dash, where the cluster greets the person,
 * lights a telltale for whatever is waiting and reads it out; their vehicles, each in its own lit
 * bay behind a door that rolls up the first time; the garages as floors of bays; and the recent
 * record as the logbook it is.
 *
 * On iOS the pull to refresh is a rev: the overscroll drives a tachometer, the thumb feels each
 * thousand, and the stop is where the garage is read again.
 */
export default function GarageScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dockSpace = useDockSpace();
  const [refreshing, setRefreshing] = useState(false);
  const { y, onScroll } = useScrollY();
  const dashboard = useQuery(dashboardQuery(api));
  const vehicles = useQuery(vehiclesQuery(api));
  const garages = useQuery(garagesQuery(api));
  const profile = useProfile();
  const tier = usePlan().data?.plan;

  const data = dashboard.data;
  const vehicleList = vehicles.data?.data ?? [];
  const garageList = garages.data ?? [];
  const spent = useSpent(vehicleList);
  // Built once per dashboard, so what reads it — the card, the bays' flags — sees one list.
  const items = useMemo(() => (data ? itemsFrom(data.attention) : []), [data]);
  const flags = useMemo(() => flagsByVehicle(items), [items]);

  const byGarage = new Map<string, Vehicle[]>();
  for (const vehicle of vehicleList) {
    byGarage.set(vehicle.garageId, [...(byGarage.get(vehicle.garageId) ?? []), vehicle]);
  }
  const attention = attentionByGarage(data?.attention, vehicles.data?.data);
  const parked = !vehicles.isPending && vehicleList.length > 0;

  // An account with no garage yet is a first run: the setup opens by itself, once a session.
  const noGarage = Boolean(data && data.summary.garages === 0);
  useEffect(() => {
    if (!noGarage || wasSetupOffered()) return;
    markSetupOffered();
    router.push('/onboarding');
  }, [noGarage, router]);

  const refresh = () => {
    setRefreshing(true);
    void Promise.allSettled([dashboard.refetch(), vehicles.refetch(), garages.refetch()]).then(() =>
      setRefreshing(false),
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[
          styles.page,
          { paddingTop: insets.top + spacing.sm, paddingBottom: dockSpace },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            // On iOS the tachometer is the indicator; the system spinner would sit over it.
            tintColor={REV ? 'transparent' : theme.primary}
            colors={[theme.primary]}
            progressBackgroundColor={theme.popover}
          />
        }
      >
        {REV ? <RevMeter y={y} refreshing={refreshing} top={insets.top} /> : null}

        {/*
         * One row: You on the left, the app's mark in the middle (user, 2026-12-01: in place of
         * the greeting), the bell on the right. Both keys are 40pt, so the mark sits truly centred.
         */}
        <Rise style={styles.topBar}>
          {/* The web's avatar, the way to You. */}
          <PressableScale
            onPress={() => router.push('/settings')}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={profile.data?.name ? `You, ${profile.data.name}` : 'You'}
            scaleTo={0.86}
          >
            <Face user={profile.data} size={40} />
          </PressableScale>
          {/* The mark with the plan beside it (user, 2026-12-02), the badge the way to the plan. */}
          <View style={styles.hello}>
            <View accessible accessibilityRole="header" accessibilityLabel="Garajj">
              <Picture
                source={theme.dark ? logoTextLight : logoText}
                style={styles.mark}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
              />
            </View>
            {tier ? (
              <PressableScale
                onPress={() => router.push('/settings/plan')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`${PLAN_NAMES[tier]} plan`}
                accessibilityHint="Opens your plan"
                scaleTo={0.9}
              >
                {/* A quiet tag, not the plan's full badge (user, 2026-12-02: "subtle"). */}
                <View
                  style={[
                    styles.planTag,
                    { backgroundColor: tier === 'PLUS' ? `${theme.primary}1A` : theme.muted },
                  ]}
                >
                  <Text
                    style={[
                      styles.planTagText,
                      {
                        color:
                          tier === 'PLUS'
                            ? theme.primary
                            : tier === 'BUSINESS'
                              ? theme.foreground
                              : theme.mutedForeground,
                      },
                    ]}
                  >
                    {PLAN_NAMES[tier].toUpperCase()}
                  </Text>
                </View>
              </PressableScale>
            ) : null}
          </View>
          <NotificationBell />
        </Rise>

        {dashboard.isError && !data ? (
          <Rise index={1}>
            <Empty
              title="Could not load your garage"
              description={dashboard.error.message}
              action={
                <Button
                  label="Try again"
                  variant="primary"
                  onPress={() => void dashboard.refetch()}
                  loading={dashboard.isFetching}
                />
              }
            />
          </Rise>
        ) : data && data.summary.garages === 0 ? (
          <Rise index={1}>
            <Empty
              title="Welcome to Garajj"
              description="Start with a garage. It holds your vehicles and the people you share them with."
              action={
                <Button
                  label="Set up my garage"
                  icon="key"
                  variant="primary"
                  onPress={() => router.push('/onboarding')}
                />
              }
            />
          </Rise>
        ) : (
          <>
            <Rise index={1} style={styles.heroGap}>
              <GarageDash data={data} items={items} />
            </Rise>

            <Rise index={3}>
              {vehicles.isPending ? (
                <ShowroomSkeleton />
              ) : parked ? (
                <Showroom vehicles={vehicleList} spent={spent} flags={flags} />
              ) : (
                <EmptyBay onAdd={() => router.push('/add/vehicle')} />
              )}
            </Rise>

            {/*
             * The garages, as a rail rather than a line of text — and the way to add one sits at
             * the end of the row it will join.
             */}
            <Rise index={4} style={styles.section}>
              <HomeHeading title="Garages" />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={GARAGE + spacing.md}
                decelerationRate="fast"
                style={{ marginHorizontal: -PAGE }}
                contentContainerStyle={styles.rail}
              >
                {garages.isPending
                  ? [0, 1].map((key) => (
                      <Skeleton key={key} width={GARAGE} height={128} style={leaf('md')} />
                    ))
                  : garageList.map((garage, index) => (
                      <Rise key={garage.id} index={index}>
                        <GarageCard
                          garage={garage}
                          vehicles={byGarage.get(garage.id)}
                          attention={attention ? (attention.get(garage.id) ?? null) : undefined}
                          onPress={() =>
                            router.push({ pathname: '/garage/[id]', params: { id: garage.id } })
                          }
                        />
                      </Rise>
                    ))}
                <NewGarageTile onPress={() => router.push('/add/garage')} />
              </ScrollView>
            </Rise>

            {data && data.recentActivity.length > 0 ? (
              <Rise index={5} style={styles.section}>
                <RecentActivity data={data} />
              </Rise>
            ) : null}
          </>
        )}
      </Animated.ScrollView>
    </View>
  );
}

type Flag = 'late' | 'soon';
type Kind = 'service' | 'papers' | 'recalls';

/**
 * The garage at a glance (user, 2026-12-01): what running it has cost this month, drawn as a
 * banking app draws it, and under it what needs the person, most pressing first: its glyph, what
 * and whose, how due in its tone, and the one thing to do about it. Three show; the rest wait
 * behind "more". With nothing waiting, one row says so and offers to plan a reminder.
 */
/*
 * Home's hero is a notched card like the vehicle tickets (user asked, 2026-11-29): even corners,
 * today's pump prices along its foot either side of the disc.
 */
function GarageDash({ data, items }: { data: Dashboard | undefined; items: readonly Item[] }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const pump = usePumpFoot();
  const foot = {
    style: styles.hero,
    left: pump.left,
    right: pump.right,
    disc: pump.disc,
    discWidth: pump.discWidth,
    discHeight: pump.discHeight,
    onDisc: pump.open,
    discLabel: pump.said,
  };

  if (!data) {
    return (
      <NotchCard {...foot}>
        <View style={styles.spend}>
          <Text style={[styles.small, { color: theme.mutedForeground }]}>
            Spent in {LONG_MONTH.format(new Date())}
          </Text>
          <Skeleton width={120} height={26} />
          <Skeleton width="100%" height={SPEND_CHART} radius={8} />
        </View>
        <View style={styles.next}>
          <View style={styles.nextRow}>
            <View style={styles.nextOpen}>
              <Skeleton width={TILE} height={TILE} radius={11} />
              <View style={styles.nextWords}>
                <Skeleton width="55%" height={12} />
                <Skeleton width="35%" height={10} />
              </View>
            </View>
          </View>
        </View>
      </NotchCard>
    );
  }

  const shown = open ? items : items.slice(0, NEXT_SHOWN);
  const hidden = items.length - NEXT_SHOWN;

  return (
    <NotchCard {...foot}>
      <SpendChart data={data} />

      <View style={styles.next}>
        {items.length === 0 ? (
          <View style={styles.nextRow}>
            <View
              accessible
              accessibilityLabel="All caught up. Nothing is due or expiring."
              style={styles.nextOpen}
            >
              <View style={[styles.nextTile, { backgroundColor: theme.successSoft }]}>
                <Icon name="checkmark" size={18} color={theme.success} />
              </View>
              <View style={styles.nextWords}>
                <Text numberOfLines={1} style={[styles.nextTitle, { color: theme.foreground }]}>
                  All caught up
                </Text>
                <Text numberOfLines={1} style={[styles.nextMeta, { color: theme.mutedForeground }]}>
                  Nothing due or expiring
                </Text>
              </View>
            </View>
            <NextKey
              icon="add"
              label="Plan"
              said="Plan a reminder"
              quiet
              onPress={() => openAdd({ mode: 'planned' })}
            />
          </View>
        ) : (
          shown.map((item, place) => <NextRow key={item.key} item={item} divided={place > 0} />)
        )}
        {hidden > 0 ? (
          <PressableScale
            onPress={() => {
              setOpen((was) => !was);
            }}
            accessibilityRole="button"
            accessibilityLabel={open ? 'Show less' : `Show ${hidden} more`}
            scaleTo={0.97}
            style={styles.more}
          >
            <View style={[styles.moreRule, { backgroundColor: theme.border }]} />
            <Text style={[styles.moreText, { color: theme.mutedForeground }]}>
              {open ? 'Show less' : `Show ${hidden} more`}
            </Text>
            <Icon
              name={open ? 'chevron-up' : 'chevron-down'}
              size={12}
              color={theme.mutedForeground}
            />
          </PressableScale>
        ) : null}
      </View>
    </NotchCard>
  );
}

/**
 * One thing that needs the person (user, 2026-12-01): its glyph on a tile washed in how pressing it
 * is, what it is over how due and whose — the status first, so a long vehicle name is what gives
 * way — and the one thing to do about it as a worded key. The row itself opens the vehicle.
 */
function NextRow({ item, divided }: { item: Item; divided: boolean }) {
  const theme = useTheme();
  const router = useRouter();
  const act = actionFor(item);
  const late = item.tone === 'late';
  return (
    <View>
      {divided ? <View style={[styles.nextRule, { backgroundColor: theme.border }]} /> : null}
      <View style={styles.nextRow}>
        <PressableScale
          onPress={() => {
            router.push({ pathname: '/vehicle/[id]', params: { id: item.vehicleId } });
          }}
          accessibilityRole="button"
          accessibilityLabel={`${item.title}, ${item.vehicle}, ${item.due}`}
          accessibilityHint={`Opens ${item.vehicle}`}
          scaleTo={0.98}
          style={styles.nextOpen}
        >
          <View
            style={[
              styles.nextTile,
              { backgroundColor: late ? theme.destructiveSoft : theme.warningSoft },
            ]}
          >
            <Glyph size={18}>{item.emoji}</Glyph>
          </View>
          <View style={styles.nextWords}>
            <Text numberOfLines={1} style={[styles.nextTitle, { color: theme.foreground }]}>
              {item.title}
            </Text>
            <Text numberOfLines={1} style={[styles.nextMeta, { color: theme.mutedForeground }]}>
              <Text
                style={[
                  styles.nextMeta,
                  styles.nextStatus,
                  { color: late ? theme.destructive : theme.warning },
                ]}
              >
                {item.short}
              </Text>
              {`  ·  ${item.vehicle}`}
            </Text>
          </View>
        </PressableScale>
        <NextKey
          icon={act.icon}
          label={act.label}
          said={`${act.label}: ${item.title}`}
          onPress={() => {
            if ('add' in act) openAdd(act.add);
            else router.push(act.href);
          }}
        />
      </View>
    </View>
  );
}

/** The one thing to do about a row, said in a word beside its icon: Log, Renew, Check, Plan. */
function NextKey({
  icon,
  label,
  said,
  quiet = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  said: string;
  quiet?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const ink = quiet ? theme.foreground : theme.primary;
  return (
    <PressableScale
      onPress={() => {
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={said}
      hitSlop={6}
      scaleTo={0.94}
      style={[styles.nextKey, { backgroundColor: quiet ? theme.muted : theme.primarySoft }]}
    >
      <Icon name={icon} size={13} color={ink} />
      <Text style={[styles.nextKeyText, { color: ink }]}>{label}</Text>
    </PressableScale>
  );
}

const SPEND_CHART = 72;
/** The next-up glyph tile, and so where every row's words start: 14 + 36 + 10. */
const TILE = 36;
const MONTH = new Intl.DateTimeFormat(DATE_LOCALE, { month: 'short', timeZone: 'UTC' });
const LONG_MONTH = new Intl.DateTimeFormat(DATE_LOCALE, { month: 'long', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat(DATE_LOCALE, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

type Range = SpendRange | 'all';
type Spending = NonNullable<Dashboard['summary']['spending']>;

/** The chart's ranges, as its dropdown lists them. */
const RANGES: readonly { key: Range; label: string }[] = [
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
  { key: 'quarter', label: '3 months' },
  { key: 'all', label: 'All time' },
];
const MONTH_YEAR = new Intl.DateTimeFormat(DATE_LOCALE, {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY_MS = 86_400_000;

/**
 * What a range draws: its name, the running total so far over `length` steps, the span before it
 * (none for all time) and what that is called, and the words under each end of the axis.
 */
function chartOf(range: Range, spending: Spending | null, now: Date) {
  if (range === 'all') {
    // By the month, from the first one anything was spent in to this one.
    const months = spending?.months ?? [];
    const [year, month] = (months[0]?.month ?? now.toISOString().slice(0, 7))
      .split('-')
      .map(Number);
    const first = Date.UTC(year!, month! - 1, 1);
    const length = (now.getUTCFullYear() - year!) * 12 + now.getUTCMonth() - (month! - 1) + 1;
    const by = new Map(months.map((row) => [row.month, row.amountMinor]));
    let total = 0;
    const so = Array.from({ length }, (_, index) => {
      total +=
        by.get(new Date(Date.UTC(year!, month! - 1 + index, 1)).toISOString().slice(0, 7)) ?? 0;
      return total;
    });
    return {
      head: 'Total spent',
      so,
      length,
      was: null,
      wasName: '',
      versus: '',
      start: MONTH_YEAR.format(first),
      end: MONTH_YEAR.format(now),
    };
  }
  const span = spanOf(range, now);
  const from = Date.parse(span.from);
  const before = Date.parse(span.before.from);
  const days = spending?.days ?? [];
  const names =
    range === 'week'
      ? { head: 'Spent this week', was: 'Last week', versus: 'last week' }
      : range === 'month'
        ? {
            head: `Spent in ${LONG_MONTH.format(from)}`,
            was: MONTH.format(before),
            versus: MONTH.format(before),
          }
        : {
            head: `Spent since ${LONG_MONTH.format(from)}`,
            was: `${MONTH.format(before)}–${MONTH.format(from - DAY_MS)}`,
            versus: `${MONTH.format(before)}–${MONTH.format(from - DAY_MS)}`,
          };
  return {
    head: names.head,
    so: climb(days, span.from, span.length, span.elapsed),
    length: span.length,
    was: climb(days, span.before.from, span.before.length),
    wasName: names.was,
    versus: names.versus,
    start: DAY.format(from),
    end: DAY.format(from + (span.length - 1) * DAY_MS),
  };
}

/**
 * What running the garage has cost, as a banking app draws it (user, 2026-12-01): the figure for
 * the range chosen at the top right — this week, month, three months, or all time — and how it
 * stands against the span before by the same point; then the running total as a copper line to
 * today, over the span before's whole, dashed, so the pace reads at a glance. Days are UTC, as the
 * API counts them.
 */
function SpendChart({ data }: { data: Dashboard }) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const [range, setRange] = useState<Range>('month');
  const [picking, setPicking] = useState<Anchor | null>(null);
  const picker = useRef<ViewInstance>(null);
  // Null with nothing ever spent; missing from an API older than the series.
  const { spending = null } = data.summary;
  const currency = spending?.currency;
  const view = chartOf(range, spending, new Date());
  const { so, was, length } = view;

  const soFar = so[so.length - 1] ?? 0;
  const wasTotal = was?.[was.length - 1] ?? 0;
  const byNow = was?.[Math.min(so.length, was.length) - 1] ?? 0;
  // Against the span before by the same point; quiet until this one has a figure to compare.
  const change = soFar > 0 && byNow > 0 ? Math.round(((soFar - byNow) / byNow) * 100) : null;
  const money = (amountMinor: number) => (currency ? compactMoney(amountMinor, currency) : '—');
  const chosen = RANGES.find((option) => option.key === range)!.label;

  // The plot: zero on the floor, the higher total near the top, every step a step of x.
  const span = Math.max(1, width - 8);
  const peak = Math.max(soFar, wasTotal) * 1.15 || 1;
  const toY = (value: number) => 6 + (1 - value / peak) * (SPEND_CHART - 10);
  const floor = toY(0);
  const path = (values: readonly number[], steps: number) =>
    `M0 ${floor}${values.map((value, step) => ` L${(((step + 1) / steps) * span).toFixed(1)} ${toY(value).toFixed(1)}`).join('')}`;
  const line = path(so, length);
  const endX = (so.length / length) * span;
  const endY = toY(soFar);
  const ring = theme.dark ? theme.card : theme.cardRaised;
  const tone =
    change === null
      ? null
      : change > 0
        ? { color: theme.warning, wash: theme.warningSoft, icon: 'arrow-up' as const }
        : change < 0
          ? { color: theme.success, wash: theme.successSoft, icon: 'arrow-down' as const }
          : { color: theme.mutedForeground, wash: theme.muted, icon: null };

  return (
    <View style={styles.spend}>
      <View style={styles.spendHead}>
        <Text
          numberOfLines={1}
          style={[styles.small, styles.spendName, { color: theme.mutedForeground }]}
        >
          {view.head}
        </Text>
        <PressableScale
          ref={picker}
          onPress={() =>
            picker.current?.measureInWindow((x, y, w, h) =>
              setPicking({ x, y, width: w, height: h }),
            )
          }
          accessibilityRole="button"
          accessibilityLabel={`Range, ${chosen}`}
          accessibilityHint="Choose what the chart covers"
          hitSlop={8}
          scaleTo={0.94}
          style={[styles.range, { backgroundColor: theme.muted }]}
        >
          <Text style={[styles.rangeText, { color: theme.foreground }]}>{chosen}</Text>
          <Icon name="chevron-down" size={11} color={theme.mutedForeground} />
        </PressableScale>
      </View>
      <View
        accessible
        accessibilityLabel={`${view.head}: ${currency ? formatMoney({ amountMinor: soFar, currency }, true) : 'nothing'}${
          change === null
            ? ''
            : change === 0
              ? `, the same as ${view.versus} by now`
              : `, ${Math.abs(change)}% ${change > 0 ? 'more' : 'less'} than ${view.versus} by now`
        }`}
        style={styles.spendHead}
      >
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1}
          style={[figure, styles.spendFigure, { color: theme.foreground }]}
        >
          {currency ? formatMoney({ amountMinor: soFar, currency }, true) : '—'}
        </Text>
        {tone ? (
          <View style={[styles.pace, { backgroundColor: tone.wash }]}>
            {tone.icon ? <Icon name={tone.icon} size={10} color={tone.color} /> : null}
            <Text style={[styles.paceText, { color: tone.color }]}>
              {change === 0 ? '=' : `${Math.abs(change!)}%`} vs {view.versus}
            </Text>
          </View>
        ) : null}
      </View>

      <View
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ height: SPEND_CHART }}
      >
        {width > 0 ? (
          <Svg width={width} height={SPEND_CHART}>
            <Defs>
              <LinearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={theme.primary} stopOpacity={0.28} />
                <Stop offset="1" stopColor={theme.primary} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Line
              x1={0}
              x2={width}
              y1={floor}
              y2={floor}
              stroke={theme.border}
              strokeWidth={StyleSheet.hairlineWidth * 2}
            />
            {was && wasTotal > 0 ? (
              <Path
                d={path(was, was.length)}
                fill="none"
                stroke={theme.mutedForeground}
                strokeOpacity={0.6}
                strokeWidth={1.5}
                strokeDasharray="3 4"
                strokeLinejoin="round"
              />
            ) : null}
            <Path d={`${line} L${endX} ${floor} L0 ${floor} Z`} fill="url(#spendFill)" />
            <Line
              x1={endX}
              x2={endX}
              y1={endY}
              y2={floor}
              stroke={theme.primary}
              strokeOpacity={0.4}
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <Path
              d={line}
              fill="none"
              stroke={theme.primary}
              strokeWidth={2.25}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            <Circle cx={endX} cy={endY} r={8} fill={theme.primary} opacity={0.16} />
            <Circle cx={endX} cy={endY} r={4} fill={theme.primary} stroke={ring} strokeWidth={2} />
          </Svg>
        ) : null}
        {/* The span before named where its line ends, so the dashes need no key. */}
        {width > 0 && wasTotal > 0 ? (
          <Text
            style={[
              styles.spendTick,
              styles.wasLabel,
              { top: Math.max(0, toY(wasTotal) - 15), color: theme.mutedForeground },
            ]}
          >
            {view.wasName} · {money(wasTotal)}
          </Text>
        ) : null}
      </View>
      <View style={styles.spendFoot}>
        <Text style={[styles.spendTick, { color: theme.mutedForeground }]}>{view.start}</Text>
        {/* Today under its dot, while it is clear of the axis' ends. */}
        {endX > 56 && endX < span - 64 ? (
          <Text style={[styles.spendTick, styles.today, { left: endX - 30, color: theme.primary }]}>
            Today
          </Text>
        ) : null}
        <Text style={[styles.spendTick, { color: theme.mutedForeground }]}>{view.end}</Text>
      </View>

      {picking ? (
        <Dropdown
          anchor={picking}
          options={RANGES.map((option) => ({
            label: option.label,
            selected: option.key === range,
            onPress: () => {
              setRange(option.key);
              setPicking(null);
            },
          }))}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}

/** What needs the person, shown before the rest wait behind "more". */
const NEXT_SHOWN = 3;

/** The one thing to do about an item, where it is done: a screen, or the + drawer's form. */
function actionFor(item: Item): {
  label: string;
  icon: IconName;
} & ({ href: Href } | { add: AddRequest }) {
  if (item.kind === 'papers') {
    return {
      label: 'Renew',
      icon: 'refresh',
      href: {
        pathname: '/add/document',
        params: {
          vehicleId: item.vehicleId,
          ...(item.documentType ? { documentType: item.documentType } : {}),
        },
      },
    };
  }
  if (item.kind === 'recalls') {
    // That recall, open in its sheet on the notifications screen.
    return {
      label: 'Check',
      icon: 'shield-checkmark',
      href: item.notificationId
        ? { pathname: '/notifications', params: { open: item.notificationId } }
        : '/notifications',
    };
  }
  // The schedule itself, so the drawer's form opens on completing it.
  return {
    label: 'Log',
    icon: 'checkmark',
    add: {
      vehicleId: item.vehicleId,
      kind: 'MAINTENANCE',
      ...(item.planId ? { planId: item.planId } : {}),
    },
  };
}

interface Item {
  key: string;
  tone: Flag;
  kind: Kind;
  title: string;
  vehicle: string;
  /** When, in words: "Overdue by 3 months", "Expires in 4 days". */
  due: string;
  /** The same, in a chip's few characters: "4 mo late", "In 12 d", "Expired", "Recall". */
  short: string;
  vehicleId: string;
  /** The job's glyph, in the web's own artwork. */
  emoji: string;
  /** A paper's kind, so renewing it opens on the same one. */
  documentType?: DocumentType;
  /** A service's schedule, so logging it completes that one. */
  planId?: string;
  /** A recall's notification, which its Check opens. */
  notificationId?: string;
}

/** A schedule's due in words, as the web's `readDue` says it. */
function dueLine(plan: Dashboard['attention']['maintenance'][number]['plan'], unit: string | null) {
  const gauge = dueGauge(plan);
  if (!gauge) return plan.status === 'OVERDUE' ? 'Overdue' : 'Due soon';
  const amount = gauge.byDistance
    ? formatDistance(Math.abs(gauge.remaining), unit)
    : spanOfDays(Math.abs(gauge.remaining));
  return gauge.remaining < 0 ? `Overdue by ${amount}` : `Due in ${amount}`;
}

/** A span in the fewest characters a stub has room for: 12 d, 4 mo, 2 yr. */
function shortSpan(days: number): string {
  if (days < 60) return `${days} d`;
  if (days < 730) return `${Math.round(days / 30.44)} mo`;
  return `${Math.round(days / 365.25)} yr`;
}

/** How due a schedule is, as its chip says it: "580 km late", "In 12 d". */
function shortDue(
  plan: Dashboard['attention']['maintenance'][number]['plan'],
  unit: string | null,
) {
  const gauge = dueGauge(plan);
  if (!gauge) return plan.status === 'OVERDUE' ? 'Overdue' : 'Due soon';
  const amount = gauge.byDistance
    ? formatDistance(Math.abs(gauge.remaining), unit)
    : shortSpan(Math.abs(gauge.remaining));
  if (gauge.remaining === 0) return 'Due now';
  return gauge.remaining < 0 ? `${amount} late` : `In ${amount}`;
}

/** A paper's glyph: the notification's own for the kinds it names, a note for the rest. */
const PAPER: Partial<Record<DocumentType, string>> = {
  REGISTRATION: '📋',
  INSURANCE: '🛡️',
  WARRANTY: '🧾',
  INSPECTION_REPORT: '🔍',
};

/**
 * What needs the person, most urgent first: services overdue, then papers expired, then recalls
 * that may apply, then what is merely coming — the web greeting's order.
 */
function itemsFrom(attention: Dashboard['attention']): Item[] {
  const items: (Item & { rank: number })[] = [];
  for (const due of attention.maintenance) {
    if (due.plan.status !== 'OVERDUE' && due.plan.status !== 'DUE_SOON') continue;
    const late = due.plan.status === 'OVERDUE';
    items.push({
      key: `plan-${due.plan.id}`,
      rank: late ? 0 : 3,
      tone: late ? 'late' : 'soon',
      kind: 'service',
      title: due.plan.title,
      vehicle: due.vehicleName,
      due: dueLine(due.plan, due.odometerUnit),
      short: shortDue(due.plan, due.odometerUnit),
      vehicleId: due.vehicleId,
      emoji: jobEmoji(due.plan.title),
      planId: due.plan.id,
    });
  }
  for (const paper of attention.documents) {
    const days = paper.daysRemaining;
    items.push({
      key: `doc-${paper.document.id}`,
      rank: days < 0 ? 1 : 4,
      tone: days < 0 ? 'late' : 'soon',
      kind: 'papers',
      title: paper.document.title,
      vehicle: paper.vehicleName,
      due:
        days < 0
          ? `Expired ${spanOfDays(-days)} ago`
          : days === 0
            ? 'Expires today'
            : `Expires in ${spanOfDays(days)}`,
      short: days < 0 ? 'Expired' : days === 0 ? 'Today' : `In ${shortSpan(days)}`,
      vehicleId: paper.vehicleId,
      emoji: PAPER[paper.document.documentType] ?? '📝',
      documentType: paper.document.documentType,
    });
  }
  for (const recall of attention.recalls) {
    items.push({
      key: `recall-${recall.notificationId}`,
      rank: 2,
      tone: 'late',
      kind: 'recalls',
      title: readableComponent(recall.component || recall.campaign),
      notificationId: recall.notificationId,
      vehicle: recall.vehicleName,
      due: 'May be under recall',
      short: 'Recall',
      vehicleId: recall.vehicleId,
      emoji: '⚠️',
    });
  }
  return items.sort((a, b) => a.rank - b.rank);
}

/** What each vehicle is waiting on, for the mark over its bay. */
function flagsByVehicle(items: readonly Item[]): ReadonlyMap<string, BayFlag> {
  const out = new Map<string, BayFlag>();
  for (const item of items) {
    const flag = out.get(item.vehicleId) ?? { late: 0, soon: 0 };
    flag[item.tone] += 1;
    out.set(item.vehicleId, flag);
  }
  return out;
}

/**
 * The pull to refresh, on iOS, as a rev: a tachometer hanging in the overscroll, its needle on the
 * pull — native-driven, so it is exactly where the thumb is — its redline where iOS starts the
 * refresh. While the garage is read again the engine idles high, the needle hunting round its
 * reading; then the page settles and the needle drops as it goes.
 */
function RevMeter({ y, refreshing, top }: { y: Animated.Value; refreshing: boolean; top: number }) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const [idle] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!refreshing || reduce) {
      idle.setValue(0);
      return;
    }
    const hunt = (toValue: number, ms: number) =>
      Animated.timing(idle, { toValue, duration: ms, easing: ease.inOut, useNativeDriver: true });
    const loop = Animated.loop(Animated.sequence([hunt(1, 130), hunt(-0.6, 190), hunt(0, 150)]));
    loop.start();
    return () => loop.stop();
  }, [refreshing, reduce, idle]);

  const progress = Animated.add(
    y.interpolate({ inputRange: [-REV_FULL, 0], outputRange: [1, 0], extrapolate: 'clamp' }),
    idle.interpolate({ inputRange: [-1, 1], outputRange: [-0.035, 0.035] }),
  ).interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp' });

  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.rev,
        {
          // Centred in the gap the pull opens: it rides down at half the pull.
          top: top + spacing.sm / 2 - REV_SIZE / 2 - 10,
          opacity: y.interpolate({
            inputRange: [-56, -14],
            outputRange: [1, 0],
            extrapolate: 'clamp',
          }),
          transform: [
            {
              translateY: y.interpolate({
                inputRange: [-400, 0],
                outputRange: [-200, 0],
                extrapolate: 'clamp',
              }),
            },
          ],
        },
      ]}
    >
      <Gauge
        progress={progress}
        size={REV_SIZE}
        redlineFrom={0.8}
        marks={['0', '1', '2', '3', '4', '5', '6', '7', '8']}
        label=""
      >
        <Text style={[figure, styles.revUnit, { color: theme.mutedForeground }]}>×1000</Text>
      </Gauge>
      <Text
        style={[typeScale.overline, styles.tight, styles.revWord, { color: theme.mutedForeground }]}
      >
        {refreshing ? 'Revving' : 'Pull to rev'}
      </Text>
    </Animated.View>
  );
}

/** What a garage's vehicles are waiting on, from the dashboard's one list of it. */
interface GarageAttention {
  late: number;
  soon: number;
  papers: number;
  /** The worst flag each vehicle carries, for the light over its bay. */
  vehicles: ReadonlyMap<string, Flag>;
}

/** The dashboard's attention list, sorted into garages through the vehicles it names. */
function attentionByGarage(
  attention: Dashboard['attention'] | undefined,
  vehicles: readonly Vehicle[] | undefined,
): ReadonlyMap<string, GarageAttention> | undefined {
  if (!attention || !vehicles) return undefined;
  const garageOf = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle.garageId]));
  const out = new Map<string, GarageAttention & { vehicles: Map<string, Flag> }>();
  const note = (vehicleId: string, flag: Flag, count: 'late' | 'soon' | 'papers') => {
    const garageId = garageOf.get(vehicleId);
    if (!garageId) return;
    const entry = out.get(garageId) ?? { late: 0, soon: 0, papers: 0, vehicles: new Map() };
    entry[count] += 1;
    if (entry.vehicles.get(vehicleId) !== 'late') entry.vehicles.set(vehicleId, flag);
    out.set(garageId, entry);
  };
  for (const item of attention.maintenance) {
    if (item.plan.status === 'OVERDUE') note(item.vehicleId, 'late', 'late');
    else if (item.plan.status === 'DUE_SOON') note(item.vehicleId, 'soon', 'soon');
  }
  for (const item of attention.documents) {
    note(item.vehicleId, item.daysRemaining < 0 ? 'late' : 'soon', 'papers');
  }
  return out;
}

const GARAGE = 236;
const BAYS = 4;
const rank = (flag: Flag | undefined) => (flag === 'late' ? 0 : flag === 'soon' ? 1 : 2);

/**
 * A garage, drawn as its floor — the web's: a row of numbered bays with painted lines between them
 * and its vehicles parked in them, the ones that need something first, a red or amber light over
 * their bay. Under it the name and its line, and the arrow that turns copper as it is pressed.
 */
function GarageCard({
  garage,
  vehicles = [],
  attention,
  onPress,
}: {
  garage: Garage;
  vehicles?: readonly Vehicle[];
  /** `null` when known to be clear; `undefined` while unknown. */
  attention?: GarageAttention | null;
  onPress: () => void;
}) {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const count = garage.vehicleCount;
  const overflows = count > BAYS;
  const parked = [...vehicles]
    .sort((a, b) => rank(attention?.vehicles.get(a.id)) - rank(attention?.vehicles.get(b.id)))
    .slice(0, overflows ? BAYS - 1 : BAYS);
  const shared = garage.role !== 'OWNER';
  const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

  return (
    <PressableScale
      onPress={onPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      accessibilityRole="button"
      accessibilityLabel={[
        garage.name,
        plural(count, 'vehicle'),
        shared ? `shared with you as ${humanise(garage.role).toLowerCase()}` : null,
        attention?.late ? `${attention.late} overdue` : null,
        attention?.soon ? `${attention.soon} due soon` : null,
        attention?.papers ? `${plural(attention.papers, 'paper')} running out` : null,
      ]
        .filter(Boolean)
        .join(', ')}
      scaleTo={0.985}
      // The bays' own solid surface: white by day, lifted by a hairline and a soft shadow.
      style={[styles.garage, bayCard(theme)]}
    >
      {/* The floor. */}
      <View
        style={[styles.floor, { backgroundColor: pressed ? theme.muted : `${theme.muted}99` }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {Array.from({ length: BAYS }, (_, bay) => {
          const vehicle = parked[bay];
          const isOverflow = overflows && bay === BAYS - 1;
          const flag = vehicle ? attention?.vehicles.get(vehicle.id) : undefined;
          return (
            <View key={bay} style={styles.bay}>
              {/* The painted line between this bay and the last. */}
              {bay > 0 ? (
                <Svg style={styles.bayLine}>
                  <Line
                    x1={1}
                    y1={0}
                    x2={1}
                    y2="100%"
                    stroke={theme.borderStrong}
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    strokeLinecap="round"
                  />
                </Svg>
              ) : null}
              <View style={styles.parking}>
                {isOverflow ? (
                  <Text style={[figure, styles.overflow, { color: theme.foreground }]}>
                    +{count - (BAYS - 1)}
                  </Text>
                ) : vehicle ? (
                  <Parked vehicle={vehicle} />
                ) : null}
              </View>
              {/* The bay's number, painted on the floor. */}
              <Text
                style={[
                  figure,
                  styles.bayNumber,
                  { color: theme.mutedForeground, opacity: vehicle || isOverflow ? 1 : 0.5 },
                ]}
              >
                {pad(bay + 1)}
              </Text>
              {flag ? (
                <View
                  style={[
                    styles.flag,
                    {
                      borderColor: theme.muted,
                      backgroundColor: flag === 'late' ? theme.destructive : theme.warning,
                    },
                  ]}
                />
              ) : null}
            </View>
          );
        })}
      </View>

      {/* The name and how many it holds; whose it is only when it is not yours. */}
      <View style={styles.garageFoot}>
        <Text numberOfLines={1} style={[styles.garageName, { color: theme.foreground }]}>
          {garage.name}
        </Text>
        <Text numberOfLines={1} style={[styles.garageMeta, { color: theme.mutedForeground }]}>
          <Text style={[figure, styles.garageMeta, { color: theme.foreground }]}>{count}</Text>{' '}
          {count === 1 ? 'vehicle' : 'vehicles'}
          {shared ? ` · ${humanise(garage.role)}` : ''}
        </Text>
      </View>
    </PressableScale>
  );
}

/**
 * A vehicle in its bay. A cutout stands on the floor; a full photo fills the bay as a picture;
 * without one, the make's badge, then the kind of vehicle.
 */
function Parked({ vehicle }: { vehicle: Vehicle }) {
  const theme = useTheme();
  const photo = vehicle.primaryPhoto;
  if (photo?.thumbnailUrl) {
    return (
      <RemoteImage
        uri={photo.thumbnailUrl}
        cacheKey={photoKey(photo, 'thumb')}
        style={photo.isCutout ? styles.parkedCutout : styles.parkedPhoto}
        contentFit={photo.isCutout ? 'contain' : 'cover'}
        contentPosition={photo.isCutout ? 'bottom' : 'center'}
        transition={200}
        accessible={false}
      />
    );
  }
  return (
    <View style={[styles.parkedBadge, { backgroundColor: theme.cardRaised }]}>
      {vehicle.make ? (
        <BrandLogo make={vehicle.make} size={32} />
      ) : (
        <Icon name={vehicleIcon(vehicle.vehicleType)} size={16} color={theme.mutedForeground} />
      )}
    </View>
  );
}

/** Room for another: an outline, so it never reads as a garage of its own. */
function NewGarageTile({ onPress }: { onPress: () => void }) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const [turn] = useState(() => new Animated.Value(0));
  const [pressed, setPressed] = useState(false);
  const to = (value: 0 | 1) => {
    setPressed(Boolean(value));
    if (reduce) return turn.setValue(value);
    Animated.timing(turn, {
      toValue: value,
      duration: 150,
      easing: ease.out,
      useNativeDriver: true,
    }).start();
  };
  return (
    <PressableScale
      onPress={() => {
        onPress();
      }}
      onPressIn={() => to(1)}
      onPressOut={() => to(0)}
      accessibilityRole="button"
      accessibilityLabel="New garage"
      scaleTo={0.97}
      style={[styles.newGarage, { borderColor: pressed ? theme.borderStrong : theme.border }]}
    >
      <Animated.View
        style={[
          styles.newGarageIcon,
          {
            backgroundColor: pressed ? theme.primary : theme.muted,
            transform: [
              { rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '90deg'] }) },
            ],
          },
        ]}
      >
        <Icon
          name="add"
          size={18}
          color={pressed ? theme.primaryForeground : theme.mutedForeground}
        />
      </Animated.View>
      <Text
        style={[
          typeScale.caption,
          styles.newGarageLabel,
          { color: pressed ? theme.foreground : theme.mutedForeground },
        ]}
      >
        New garage
      </Text>
    </PressableScale>
  );
}

/** A section's name on Home (user, 2026-11-29): small, upper case, quiet, and no count. */
function HomeHeading({ title }: { title: string }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={1}
      style={[typeScale.overline, styles.tight, { color: theme.mutedForeground }]}
    >
      {title}
    </Text>
  );
}

/**
 * Recent activity as the logbook it is — the vehicle Logs' own parts, so an entry looks the same
 * wherever it is read. On this page every entry can be a different vehicle, so the vehicle leads
 * its facts, and the whole card goes to that vehicle.
 */
function RecentActivity({ data }: { data: Dashboard }) {
  const router = useRouter();
  const months = groupByMonth(data.recentActivity);
  let row = 0;
  return (
    <>
      <HomeHeading title="Recent activity" />
      <View>
        {months.map((group) => (
          <View key={group.key} style={styles.activityMonth}>
            <LedgerMonth group={group} />
            {/* Straight on the page, no card (user, 2026-11-28), as the vehicle's Logs. */}
            <View>
              {group.items.map((item, place) => {
                const kind = humanise(item.eventType);
                const title = entryTitle(item.eventType, item.title, item.route);
                const when = ledgerDate(item.occurredAt);
                return (
                  <LedgerRow
                    key={item.id}
                    eventType={item.eventType}
                    title={title}
                    occurredAt={item.occurredAt}
                    previousAt={place > 0 ? group.items[place - 1]!.occurredAt : undefined}
                    // On this page every entry can be a different vehicle, so it is named.
                    meta={[item.vehicleName]}
                    route={item.route}
                    // Nothing paid: a trip says how far it went.
                    aside={item.trip ? formatDistance(item.trip.distance, item.trip.unit) : null}
                    cost={item.cost}
                    onPress={() =>
                      router.push({ pathname: '/vehicle/[id]', params: { id: item.vehicleId } })
                    }
                    accessibilityLabel={[
                      when,
                      `${kind}: ${title}`,
                      item.vehicleName,
                      item.cost ? formatMoney(item.cost) : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    accessibilityHint={`Opens ${item.vehicleName}`}
                    index={row++}
                  />
                );
              })}
            </View>
          </View>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // More room between sections (user, 2026-11-29).
  page: { paddingHorizontal: PAGE, gap: spacing.xxl + spacing.sm },
  section: { gap: spacing.md },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    marginBottom: -spacing.sm,
  },
  hello: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  planTag: { height: 18, justifyContent: 'center', paddingHorizontal: 7, borderRadius: 9 },
  planTagText: { fontSize: 9.5, lineHeight: 12, fontWeight: '700', letterSpacing: 0.6 },
  // The wordmark, at the height the greeting's line stood.
  mark: { width: 86, height: 24 },
  heroGap: { paddingTop: 2 },
  hero: { paddingBottom: 12, gap: 8 },
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 14 + TILE + 10,
    paddingRight: 14,
    paddingTop: 2,
    paddingBottom: 6,
  },
  moreRule: {
    position: 'absolute',
    top: 0,
    left: 14 + TILE + 10,
    right: 14,
    height: StyleSheet.hairlineWidth,
  },
  moreText: { paddingTop: 6, fontSize: 11.5, lineHeight: 15, fontWeight: '600' },
  // The month's spend, straight on the card, its edges on the rows' 14pt inset.
  spend: { gap: 6, paddingHorizontal: 14, paddingTop: 14 },
  spendHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  // Home's small words: sentence case, untracked (user, 2026-12-01).
  small: { fontSize: 11, lineHeight: 14, fontWeight: '500', letterSpacing: 0 },
  spendFigure: {
    flexShrink: 1,
    fontSize: 30,
    lineHeight: 34,
    fontWeight: '600',
    letterSpacing: -1,
  },
  pace: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 20,
    paddingHorizontal: 7,
    borderRadius: 6,
  },
  paceText: { fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0 },
  spendFoot: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -2 },
  spendTick: { fontSize: 10, lineHeight: 13, fontWeight: '500', letterSpacing: 0 },
  wasLabel: { position: 'absolute', right: 0 },
  today: { position: 'absolute', top: 0, width: 60, textAlign: 'center', fontWeight: '600' },
  next: { paddingBottom: 2 },
  spendName: { flexShrink: 1 },
  range: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 24,
    paddingLeft: 9,
    paddingRight: 7,
    borderRadius: 12,
  },
  rangeText: { fontSize: 11.5, lineHeight: 15, fontWeight: '600', letterSpacing: 0 },
  nextRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 14 },
  nextOpen: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 14,
    paddingVertical: 9,
  },
  nextTile: {
    width: TILE,
    height: TILE,
    borderRadius: 11,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextWords: { flex: 1, minWidth: 0, gap: 2 },
  nextTitle: { fontSize: 14, lineHeight: 18, fontWeight: '600', letterSpacing: -0.1 },
  nextMeta: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  nextStatus: { fontWeight: '700' },
  nextRule: { height: StyleSheet.hairlineWidth, marginLeft: 14 + TILE + 10, marginRight: 14 },
  nextKey: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 15,
  },
  nextKeyText: { fontSize: 12.5, lineHeight: 16, fontWeight: '600' },

  rev: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  revUnit: { fontSize: 8, lineHeight: 10, fontWeight: '600' },
  revWord: { fontSize: 9, lineHeight: 11, marginTop: -6 },
  tight: { letterSpacing: TIGHT },

  rail: { gap: spacing.md, paddingHorizontal: PAGE, paddingVertical: 2 },
  activityMonth: { gap: spacing.sm, marginBottom: spacing.md },
  garage: {
    width: GARAGE,
    ...leaf('md'),
    padding: 8,
    paddingBottom: 12,
    gap: 10,
  },
  floor: {
    flexDirection: 'row',
    // The card's leaf less its 8pt bezel, so the floor's corners run with the card's.
    ...leaf('md', 8),
    overflow: 'hidden',
    paddingHorizontal: 4,
    paddingTop: 6,
  },
  bay: {
    flex: 1,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  bayLine: { position: 'absolute', left: 0, top: 8, bottom: 8, width: 2 },
  parking: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  overflow: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  bayNumber: { fontSize: 9, fontWeight: '600', letterSpacing: TIGHT, marginTop: 2 },
  flag: {
    position: 'absolute',
    right: 6,
    top: 4,
    width: 9,
    height: 9,
    borderRadius: 5,
    borderWidth: 2,
  },
  parkedCutout: { width: '100%', height: '100%' },
  parkedPhoto: { width: '100%', height: '100%', borderRadius: 8 },
  parkedBadge: {
    width: 32,
    height: 32,
    borderRadius: 10,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  garageFoot: { gap: 1, paddingHorizontal: 6 },
  garageName: { fontSize: 15, lineHeight: 20, fontWeight: '700', letterSpacing: -0.25 },
  garageMeta: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  newGarage: {
    width: 92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    ...leaf('md'),
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  newGarageLabel: { fontWeight: '600', textAlign: 'center' },
  newGarageIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
