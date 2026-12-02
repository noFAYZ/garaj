import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import type {
  MaintenancePlan,
  PlannedItem,
  Task,
  Vehicle,
  VehicleEvent,
} from '@vehicle-os/contracts';
import { positionsForJob } from '@vehicle-os/domain';
import {
  activityQuery,
  documentsQuery,
  photosQuery,
  queryKeys,
} from '@vehicle-os/api-client/react';
import {
  daysUntil,
  dueGauge,
  groupByMonth,
  odometerDeltas,
  spanOfDays,
  type DueGauge,
} from '@vehicle-os/ui';
import {
  lastFitted,
  PartChips,
  PartIcon,
  positionLabel,
  useParts,
  type PartLike,
} from '@/components/parts-kit';
import { photoKey } from '@/components/remote-image';
import {
  FactChips,
  fillQuantity,
  entryTitle,
  type Filed,
  KindIcon,
  LedgerMonth,
  LedgerPlaceholder,
  LedgerRow,
  useSurface,
} from '@/components/timeline';
import { openAdd } from '@/lib/add-request';
import { api } from '@/lib/api';
import { jobEmoji } from '@/lib/emoji';
import { ledgerDate, unitPrice } from '@/lib/ledger';
import { DATE_LOCALE, formatDistance, formatMoney, humanise } from '@/lib/format';
import { Glyph, ToneChip, type Tone, Icon } from '@/lib/instrument';
import { PressableScale, Pulse } from '@/lib/motion';
import {
  discard,
  enqueue,
  flush,
  usePendingWrites,
  type PendingWrite,
  type SentWrite,
} from '@/lib/offline';
import { CARD, leaf, spacing, typeScale, useTheme, type Theme } from '@/lib/theme';
import { Button, Pairs, Skeleton } from '@/lib/ui';

const DATE = new Intl.DateTimeFormat(DATE_LOCALE, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/** A done entry that lives on this phone until the queue has sent it. */
type LocalEvent = VehicleEvent & {
  readonly local: { readonly writeId: string; readonly error?: string };
};

const money = (amount: unknown, currency: unknown) =>
  typeof amount === 'number' && typeof currency === 'string'
    ? { amountMinor: amount, currency }
    : null;

/**
 * Queued writes, drawn as the entries they will become, so a fill-up shows in the logbook the
 * moment it is saved rather than when the network allows. A write the server has just accepted
 * stays until this feed's own data is newer than the send — then the server's copy replaces it.
 */
function localEvents(
  writes: readonly (PendingWrite | SentWrite)[],
  vehicleId: string,
  schedules: readonly MaintenancePlan[],
  dataUpdatedAt: number,
): LocalEvent[] {
  return writes.flatMap((write): LocalEvent[] => {
    if ('sentAt' in write && write.sentAt <= dataUpdatedAt) return [];
    if (
      (write.kind !== 'event' &&
        write.kind !== 'maintenance' &&
        write.kind !== 'maintenance-log') ||
      write.vehicleId !== vehicleId
    ) {
      return [];
    }
    // What the entry will be, read off the body each kind actually sends.
    const shown =
      write.kind === 'event'
        ? {
            eventType: write.body.eventType,
            title: write.body.title,
            occurredAt: write.body.occurredAt,
            cost: money(write.body.costAmountMinor, write.body.costCurrency),
            description: write.body.description ?? null,
          }
        : {
            eventType: 'MAINTENANCE' as const,
            title:
              write.kind === 'maintenance-log'
                ? write.body.title
                : (write.body.workPerformed ??
                  schedules.find((plan) => plan.id === write.planId)?.title ??
                  'Service'),
            occurredAt: write.body.performedAt,
            cost: money(write.body.laborCostAmountMinor, write.body.costCurrency),
            description: null,
          };
    return [
      {
        id: `local-${write.id}`,
        ...shown,
        odometer: write.body.odometer ?? null,
        odometerUnit: write.body.odometerUnit ?? null,
        provider: null,
        local: { writeId: write.id, error: write.error },
      } as unknown as LocalEvent,
    ];
  });
}

const isLocal = (event: VehicleEvent): event is LocalEvent => 'local' in event;

/** Late, or due within the week — the web's line, so both apps split the list in the same place. */
function needsYou(item: PlannedItem): boolean {
  if (item.kind === 'SCHEDULE') {
    return item.schedule.status === 'OVERDUE' || item.schedule.status === 'DUE_SOON';
  }
  return item.task.dueDate !== null && daysUntil(item.task.dueDate) <= 7;
}

/**
 * A vehicle's logbook: the record only, newest first and straight in — no heading over it, the dock
 * already says where you are — month by month, each month on a card of its own under its heading
 * (user asked: as Home's recent activity), each day on the road, down to where it starts. Every
 * entry opens. What is coming up is Reminders' alone, so the two never repeat.
 */
export function ActivityFeed({
  vehicle,
  bottom = 0,
}: {
  vehicle: Vehicle;
  /** Room under the last entry, for what floats over the page's foot. */
  bottom?: number;
}) {
  const theme = useTheme();
  const [showOlder, setShowOlder] = useState(false);

  // No filter chips (user asked): the whole record, always.
  const activity = useQuery(activityQuery(api, vehicle.id));

  /*
   * Older pages after the first. The first page's cursor is in the key: once an entry is added the
   * first page shifts by one, and pages fetched from the old cursor would skip the entry that
   * crossed the boundary.
   */
  const firstCursor = activity.data?.done.pagination.nextCursor ?? null;
  const older = useInfiniteQuery({
    queryKey: [...queryKeys.activity(vehicle.id), 'older', firstCursor],
    queryFn: ({ pageParam }) => api.activity(vehicle.id, { cursor: pageParam }),
    initialPageParam: firstCursor ?? '',
    getNextPageParam: (page) => page.done.pagination.nextCursor ?? undefined,
    enabled: showOlder && firstCursor !== null,
    // While a shifted first page refetches the older ones, the ones on screen stay on screen.
    placeholderData: keepPreviousData,
  });
  /*
   * How many older pages the person has asked for. A new entry moves the first page's cursor and
   * so the key above, and the history they had scrolled back through would otherwise collapse to
   * one page; this asks for the same number again from the new cursor.
   */
  const [olderPages, setOlderPages] = useState(1);
  const loadedPages = older.isPlaceholderData ? 0 : (older.data?.pages.length ?? 0);
  useEffect(() => {
    if (!showOlder || older.isFetching || !older.hasNextPage) return;
    if (loadedPages > 0 && loadedPages < olderPages) void older.fetchNextPage();
  }, [showOlder, older, loadedPages, olderPages]);

  /*
   * What is filed against each entry, for its thumbnail: the vehicle page already reads both, so
   * this is the cache, not two more requests. A photo is the preferred picture, then a paper's.
   */
  const photos = useQuery(photosQuery(api, vehicle.id));
  const papers = useQuery(documentsQuery(api, vehicle.id));
  const filed = useMemo(() => {
    const byEvent = new Map<string, Filed>();
    const add = (eventId: string | null, uri: string | null, cacheKey: string) => {
      if (!eventId) return;
      const seen = byEvent.get(eventId);
      byEvent.set(
        eventId,
        seen
          ? { ...(seen.uri || !uri ? seen : { uri, cacheKey }), count: seen.count + 1 }
          : { uri, cacheKey, count: 1 },
      );
    };
    for (const photo of photos.data ?? []) {
      add(photo.eventId, photo.thumbnailUrl, photoKey(photo, 'thumb'));
    }
    for (const paper of papers.data?.data ?? []) {
      add(paper.eventId, paper.thumbnailUrl, `document:${paper.id}`);
    }
    return byEvent;
  }, [photos.data, papers.data]);

  // What went in with each entry, for its chips: the parts read the Upkeep tab shares.
  const { history: partLines } = useParts(vehicle);
  const partsByEvent = useMemo(() => {
    const byEvent = new Map<string, PartLike[]>();
    for (const part of partLines) {
      if (part.eventId) byEvent.set(part.eventId, [...(byEvent.get(part.eventId) ?? []), part]);
    }
    return byEvent;
  }, [partLines]);

  const planned = activity.data?.planned;
  const writes = usePendingWrites();
  const updatedAt = activity.dataUpdatedAt;
  const local = useMemo(() => {
    const schedules = (planned ?? []).flatMap((item) =>
      item.kind === 'SCHEDULE' ? [item.schedule] : [],
    );
    return localEvents(writes, vehicle.id, schedules, updatedAt);
  }, [writes, vehicle.id, planned, updatedAt]);
  // What this vehicle still has waiting on the network, failed entries aside.
  const waiting = writes.filter(
    (write) =>
      !write.error &&
      !('sentAt' in write) &&
      'vehicleId' in write &&
      write.vehicleId === vehicle.id,
  ).length;
  /*
   * Newest first by when each entry happened, the server's order — with this phone's unsent
   * entries slotted in by the same rule rather than stacked on top.
   */
  /*
   * The record, derived once per change of what goes into it — not on every render. A pending
   * write ticking or the sync strip would otherwise re-sort, re-group and
   * re-measure the whole loaded history each time. The rows themselves are memoised below, so an
   * entry that did not change is not drawn again either.
   */
  const firstPage = activity.data?.done.data;
  const olderData = showOlder ? older.data : undefined;
  const { done, groups, deltas } = useMemo(() => {
    const seen = new Set<string>();
    const rows = [
      ...local,
      ...(firstPage ?? []),
      ...(olderData?.pages.flatMap((page) => page.done.data) ?? []),
    ]
      // A boundary the first page moved across can repeat an entry between two pages.
      .filter((event) => (seen.has(event.id) ? false : (seen.add(event.id), true)))
      .map((event) => ({ event, at: Date.parse(event.occurredAt) }))
      .sort((a, b) => b.at - a.at)
      .map(({ event }) => event);
    return { done: rows, groups: groupByMonth(rows), deltas: odometerDeltas(rows) };
  }, [local, firstPage, olderData]);
  const hasMore = showOlder
    ? firstCursor !== null && (older.isPending || older.hasNextPage)
    : (activity.data?.done.pagination.hasMore ?? false);

  // Rows numbered down the page, for the entrance stagger across months.
  let row = 0;

  const logFirst = () => openAdd({ vehicleId: vehicle.id });

  return (
    <View style={{ flexGrow: 1, gap: spacing.md, paddingBottom: spacing.sm + bottom }}>
      {waiting > 0 ? <SyncStrip count={waiting} /> : null}

      {activity.isPending ? (
        <View>
          <LedgerPlaceholder />
        </View>
      ) : activity.isError && !activity.data ? (
        <View>
          <View style={styles.empty}>
            <Glyph size={28}>📡</Glyph>
            <Text style={[typeScale.headline, { color: theme.foreground }]}>
              The record did not load
            </Text>
            <Text
              style={[typeScale.caption, { color: theme.mutedForeground, textAlign: 'center' }]}
            >
              {(activity.error as Error).message}
            </Text>
            <Button label="Try again" onPress={() => void activity.refetch()} />
          </View>
        </View>
      ) : done.length === 0 ? (
        <View>
          <View style={styles.empty}>
            <Glyph size={30}>📝</Glyph>
            <Text style={[typeScale.headline, { color: theme.foreground }]}>
              Nothing recorded yet
            </Text>
            <Text style={[typeScale.label, styles.emptyText, { color: theme.mutedForeground }]}>
              Every service, fill-up, repair, payment and note you add becomes part of this
              vehicle's activity.
            </Text>
            <Button label="Log the first entry" icon="add" variant="primary" onPress={logFirst} />
          </View>
        </View>
      ) : (
        <View style={{ gap: spacing.md, opacity: activity.isPlaceholderData ? 0.6 : 1 }}>
          {/* Each month under its heading, straight on the page: no card, the content's full width (user asked). */}
          {groups.map((group) => (
            <View key={group.key} style={styles.month}>
              <LedgerMonth group={group} />
              <View>
                {group.items.map((event, place) => (
                  <DoneRow
                    key={event.id}
                    event={event}
                    previousAt={place > 0 ? group.items[place - 1]!.occurredAt : undefined}
                    delta={deltas.get(event.id) ?? null}
                    filed={filed.get(event.id) ?? null}
                    parts={partsByEvent.get(event.id) ?? null}
                    index={row++}
                  />
                ))}
              </View>
            </View>
          ))}

          {/* Under the last month: the way into older pages, or where the record starts. */}
          <View style={styles.end}>
            {hasMore ? (
              <Button
                label="Load older entries"
                size="sm"
                icon="chevron-down"
                loading={older.isFetching}
                onPress={() => {
                  if (!showOlder) return setShowOlder(true);
                  setOlderPages(loadedPages + 1);
                  void older.fetchNextPage();
                }}
              />
            ) : (
              <Text style={[styles.endText, { color: theme.mutedForeground }]}>
                Start of the record · {DATE.format(new Date(done.at(-1)!.occurredAt))}
              </Text>
            )}
          </View>
          {older.isError ? (
            <Text
              accessibilityRole="alert"
              style={[typeScale.caption, { color: theme.destructive, textAlign: 'center' }]}
            >
              {(older.error as Error).message}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}

const plannedKey = (item: PlannedItem) =>
  item.kind === 'SCHEDULE' ? `s-${item.schedule.id}` : `t-${item.task.id}`;

const SCHEDULE_TONE: Record<MaintenancePlan['status'], Tone> = {
  OVERDUE: 'destructive',
  DUE_SOON: 'warning',
  OK: 'neutral',
  UNSCHEDULED: 'neutral',
};

/**
 * A schedule's due, in words and a tone, with how far along its interval it is — the web's
 * `readDue`, so "Overdue by 580 km" is worded one way on both platforms.
 */
export function readDue(
  plan: MaintenancePlan,
  unit: Vehicle['odometerUnit'],
): { headline: string; tone: Tone; gauge: DueGauge | null } {
  const tone = SCHEDULE_TONE[plan.status];
  const gauge = dueGauge(plan);
  if (!gauge) return { headline: 'Not logged yet', tone, gauge: null };
  const amount = gauge.byDistance
    ? formatDistance(Math.abs(gauge.remaining), unit)
    : spanOfDays(Math.abs(gauge.remaining));
  const headline =
    gauge.remaining < 0
      ? `Overdue by ${amount}`
      : gauge.remaining === 0
        ? gauge.byDistance
          ? 'Due now'
          : 'Due today'
        : `Due in ${amount}`;
  return { headline, tone, gauge };
}

/** What a reminder's road, ring and dot are drawn in: copper while it is coming. */
const toneColor = (theme: Theme, tone: Tone) =>
  tone === 'destructive' ? theme.destructive : tone === 'warning' ? theme.warning : theme.primary;

/**
 * How far along a reminder is, as a thin ring round its glyph: copper while it is coming, amber
 * when it is close, full and red once it is late. Drawn still.
 */
export function DueRing({
  plan,
  unit,
  size,
  glyph,
}: {
  plan: MaintenancePlan;
  unit: Vehicle['odometerUnit'];
  size: number;
  /** The glyph's own size inside the ring. */
  glyph: number;
}) {
  const theme = useTheme();
  const { tone, gauge } = readDue(plan, unit);
  const stroke = size > 32 ? 3 : 2.25;
  const r = (size - stroke) / 2;
  const round = 2 * Math.PI * r;
  // No baseline yet: an empty track, unless the plan is already late.
  const progress = Math.min(1, Math.max(0, gauge?.progress ?? (tone === 'destructive' ? 1 : 0)));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg
        width={size}
        height={size}
        style={[StyleSheet.absoluteFill, { transform: [{ rotate: '-90deg' }] }]}
      >
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={theme.border}
          strokeWidth={stroke}
          fill="none"
        />
        {progress > 0 ? (
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={toneColor(theme, tone)}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${round * progress} ${round}`}
            fill="none"
          />
        ) : null}
      </Svg>
      <Glyph size={glyph}>{jobEmoji(plan.title)}</Glyph>
    </View>
  );
}

/**
 * The way from the last time to the next, as a road cut into the card: filled in the reminder's
 * colour up to where the vehicle is now, a flag where it falls due. Late, the road runs on past
 * the flag, the overrun to scale (capped at as long again), so how late reads at a glance.
 */
function DueRoad({ progress, color }: { progress: number; color: string }) {
  const theme = useTheme();
  const surface = useSurface();
  const span = Math.min(2, Math.max(1, progress));
  const due = 100 / span;
  const now = Math.min(progress, 2) * due;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.road}
    >
      <View style={[styles.track, { backgroundColor: theme.background }]}>
        <View style={[styles.trackFill, { width: `${now}%`, backgroundColor: color }]} />
      </View>
      <View style={[styles.flag, { left: `${due}%` }]}>
        <Icon
          name="flag"
          size={14}
          color={progress >= 1 ? theme.destructive : theme.mutedForeground}
        />
      </View>
      <View
        style={[styles.now, { left: `${now}%`, backgroundColor: color, borderColor: surface }]}
      />
    </View>
  );
}

function taskDue(task: Task): { headline: string; tone: Tone } | null {
  if (!task.dueDate) return null;
  const days = daysUntil(task.dueDate);
  if (days < 0)
    return { headline: `${-days} ${days === -1 ? 'day' : 'days'} late`, tone: 'destructive' };
  if (days === 0) return { headline: 'Due today', tone: 'warning' };
  if (days <= 7)
    return { headline: `Due in ${days} ${days === 1 ? 'day' : 'days'}`, tone: 'warning' };
  return {
    headline: `Due ${new Date(`${task.dueDate}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`,
    tone: 'neutral',
  };
}

/** A planned job as every view words it: its name and glyph, its due in words and a tone. */
export interface NextUp {
  title: string;
  headline: string;
  tone: Tone;
  emoji: string;
}

function readItem(
  item: PlannedItem,
  unit: Vehicle['odometerUnit'],
): NextUp & { gauge: DueGauge | null } {
  if (item.kind === 'SCHEDULE') {
    const { headline, tone, gauge } = readDue(item.schedule, unit);
    return {
      title: item.schedule.title,
      headline,
      tone,
      gauge,
      emoji: jobEmoji(item.schedule.title),
    };
  }
  const due = taskDue(item.task);
  return {
    title: item.task.title,
    headline: due?.headline ?? 'No due date',
    tone: due?.tone ?? 'neutral',
    gauge: null,
    emoji: '🗓️',
  };
}

/**
 * What a vehicle needs next, for its hero: anything late before anything soon, and otherwise the
 * first job the server lists — which is the nearest due.
 */
export function nextUp(
  planned: readonly PlannedItem[],
  unit: Vehicle['odometerUnit'],
): NextUp | null {
  const rank = (tone: Tone) => (tone === 'destructive' ? 0 : tone === 'warning' ? 1 : 2);
  // A stable sort: within a tone, the server's order — nearest due first — stands.
  return (
    planned.map((item) => readItem(item, unit)).sort((a, b) => rank(a.tone) - rank(b.tone))[0] ??
    null
  );
}

/** Ticking a one-off job off. Queued, so it works without signal; it dims at once. */
function useTaskDone(task: Task | null, vehicleId: string) {
  const queryClient = useQueryClient();
  const [ticked, setTicked] = useState(false);
  const complete = useMutation({
    mutationFn: async () => {
      await enqueue({ kind: 'task-status', taskId: task!.id, status: 'COMPLETED' });
      await flush();
    },
    onMutate: () => {
      setTicked(true);
    },
    onError: () => setTicked(false),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.activity(vehicleId) });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
  return { ticked, done: () => task && !ticked && complete.mutate() };
}

/**
 * Saying it is done: Log for a service — the form opens on completing it — or ticking a one-off
 * off. A worded copper pill on a lead card, filled once it is late; a round key on a tile.
 */
function DoneKey({
  item,
  vehicleId,
  round = false,
  strong = false,
  ticked,
  onDone,
}: {
  item: PlannedItem;
  vehicleId: string;
  round?: boolean;
  strong?: boolean;
  ticked: boolean;
  onDone: () => void;
}) {
  const theme = useTheme();
  const task = item.kind === 'TASK';
  const filled = strong || ticked;
  const fill = filled ? theme.primary : round ? theme.background : theme.primarySoft;
  const ink = filled ? theme.primaryForeground : round ? theme.foreground : theme.primary;
  const title = task ? item.task.title : item.schedule.title;
  return (
    <PressableScale
      onPress={() => {
        if (task) onDone();
        // The reminder itself, so the form opens on completing it rather than on a list.
        else openAdd({ vehicleId, kind: 'MAINTENANCE', planId: item.schedule.id });
      }}
      accessibilityRole={task ? 'checkbox' : 'button'}
      accessibilityState={task ? { checked: ticked } : undefined}
      accessibilityLabel={task ? `Complete ${title}` : `Log ${title}`}
      hitSlop={8}
      scaleTo={0.92}
      style={[round ? styles.keyRound : styles.keyPill, { backgroundColor: fill }]}
    >
      <Icon name="checkmark" size={round ? 16 : 13} color={ink} />
      {round ? null : <Text style={[styles.keyText, { color: ink }]}>{task ? 'Done' : 'Log'}</Text>}
    </PressableScale>
  );
}

/**
 * What needs you, given the room: the job's glyph on a tile washed in how near it is, its name
 * over its due, the way to say it is done, and the road from the last time to the next — then,
 * when the parts record knows it, what went in last time, to buy before doing it again.
 */
function DueCard({ item, vehicle }: { item: PlannedItem; vehicle: Vehicle }) {
  const theme = useTheme();
  const surface = useSurface();
  const { title, emoji, headline, tone, gauge } = readItem(item, vehicle.odometerUnit);
  const { ticked, done } = useTaskDone(item.kind === 'TASK' ? item.task : null, vehicle.id);
  const { current, positions } = useParts(vehicle);
  const fits =
    item.kind === 'SCHEDULE'
      ? positionsForJob(item.schedule.title).filter((position) => positions.includes(position))
      : [];
  const last = lastFitted(current, fits);
  const lastAt = fits.find((position) => current.has(position));
  const color = toneColor(theme, tone);
  return (
    <View style={[styles.lead, { backgroundColor: surface, opacity: ticked ? 0.55 : 1 }]}>
      <View style={styles.leadHead}>
        <KindIcon
          emoji={emoji}
          size={44}
          tint={
            tone === 'destructive'
              ? theme.destructiveSoft
              : tone === 'warning'
                ? theme.warningSoft
                : theme.background
          }
        />
        <View accessible style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text
            numberOfLines={1}
            style={[
              styles.leadTitle,
              { color: theme.foreground, textDecorationLine: ticked ? 'line-through' : 'none' },
            ]}
          >
            {title}
          </Text>
          <View style={styles.status}>
            {tone === 'destructive' ? (
              <Pulse color={color} size={7} />
            ) : (
              <View style={[styles.dot, { backgroundColor: color }]} />
            )}
            <Text
              numberOfLines={1}
              style={[
                styles.leadDue,
                { color: tone === 'neutral' ? theme.mutedForeground : color },
              ]}
            >
              {headline}
            </Text>
          </View>
        </View>
        <DoneKey
          item={item}
          vehicleId={vehicle.id}
          strong={tone === 'destructive'}
          ticked={ticked}
          onDone={done}
        />
      </View>
      {gauge ? <DueRoad progress={gauge.progress} color={color} /> : null}
      {last && lastAt ? (
        <View
          accessible
          accessibilityLabel={`Last time: ${last}`}
          style={[styles.last, { backgroundColor: theme.background }]}
        >
          <PartIcon position={lastAt} size={13} bare />
          <Text numberOfLines={1} style={[styles.lastText, { color: theme.mutedForeground }]}>
            {last}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** A job further off, as a tile: its ring of the interval used, its name, its due, a round key. */
function DueTile({ item, vehicle }: { item: PlannedItem; vehicle: Vehicle }) {
  const theme = useTheme();
  const surface = useSurface();
  const { title, emoji, headline, tone } = readItem(item, vehicle.odometerUnit);
  const { ticked, done } = useTaskDone(item.kind === 'TASK' ? item.task : null, vehicle.id);
  return (
    <View style={[styles.tile, { backgroundColor: surface, opacity: ticked ? 0.55 : 1 }]}>
      <View style={styles.tileHead}>
        {item.kind === 'SCHEDULE' ? (
          <DueRing plan={item.schedule} unit={vehicle.odometerUnit} size={42} glyph={21} />
        ) : (
          <KindIcon emoji={emoji} size={42} tint={theme.background} />
        )}
        <DoneKey item={item} vehicleId={vehicle.id} round ticked={ticked} onDone={done} />
      </View>
      <View accessible style={styles.tileWords}>
        <Text
          numberOfLines={2}
          style={[
            styles.tileTitle,
            { color: theme.foreground, textDecorationLine: ticked ? 'line-through' : 'none' },
          ]}
        >
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.tileDue,
            { color: tone === 'neutral' ? theme.mutedForeground : toneColor(theme, tone) },
          ]}
        >
          {headline}
        </Text>
      </View>
    </View>
  );
}

/**
 * One done entry on the road, with what only a vehicle's own record knows: where the odometer
 * stood and how far it had gone since the reading before — the range of a tank, the gap between
 * services — the fill's quantity, who did it, and the note. A title that only repeats the kind
 * ("Fuel", filed under Fuel) gives the kind's place in the line to the rest. The whole row opens
 * it; an entry still on this phone says so and, if the server refused it, offers to let it go.
 */
/*
 * Memoised: every prop is a value or an entry object that React Query keeps the same identity for
 * while it is unchanged, so a refetch, a sync or a new entry redraws only the rows that moved.
 */
const DoneRow = memo(function DoneRow({
  event,
  previousAt,
  delta,
  filed,
  parts,
  index,
}: {
  event: VehicleEvent;
  /** The entry above it in its month: a day's first entry names the day. */
  previousAt: string | undefined;
  delta: number | null;
  filed: Filed | null;
  /** The parts and fluids that went in with it. */
  parts: readonly PartLike[] | null;
  index: number;
}) {
  const theme = useTheme();
  const router = useRouter();
  const local = isLocal(event) ? event.local : null;
  const { quantity, rest: note } = fillQuantity(event.eventType, event.description);
  const kind = humanise(event.eventType);
  const title = entryTitle(event.eventType, event.title, event.route);
  const unit = event.odometerUnit;
  const when = ledgerDate(event.occurredAt);
  // A fill's litres as a chip under it, what one cost said quietly inside it (user asked).
  const fill = event.eventType === 'FUEL' || event.eventType === 'CHARGE';
  const price = fill ? unitPrice(event.cost, quantity) : null;
  const facts = quantity
    ? [
        {
          icon:
            event.eventType === 'CHARGE' ? ('flash-outline' as const) : ('water-outline' as const),
          text: quantity,
          aside: price ? `${formatMoney(price.price)}/${price.per}` : undefined,
        },
      ]
    : [];

  return (
    <LedgerRow
      eventType={event.eventType}
      title={title}
      occurredAt={event.occurredAt}
      previousAt={previousAt}
      // A trip says what it was for, its ends drawn under it; anything else where it was done.
      meta={[event.trip ? humanise(event.trip.purpose) : event.provider]}
      pinned={!event.trip && Boolean(event.location && event.provider)}
      route={event.route}
      cost={event.cost}
      // Nothing paid: a trip says how far it went, a reading where the odometer stands.
      aside={
        event.cost
          ? null
          : event.trip
            ? formatDistance(event.trip.distance, unit)
            : event.odometer !== null
              ? formatDistance(event.odometer, unit)
              : null
      }
      // Under the figure, how far since the reading before; a fill's litres are its chips.
      trail={fill ? [] : [quantity]}
      change={
        // A trip's distance already says how far it came.
        delta === null || event.trip
          ? null
          : {
              text: `${delta > 0 ? '+' : '−'}${formatDistance(Math.abs(delta), unit)}`,
              up: delta > 0,
            }
      }
      note={note}
      filed={filed}
      state={local ? (local.error ? 'failed' : 'waiting') : undefined}
      // Not one still queued: it has no id on the server yet.
      onPress={
        local
          ? undefined
          : () =>
              router.push({
                pathname: '/event/[id]',
                params: { id: event.id, vehicleId: event.vehicleId },
              })
      }
      accessibilityLabel={[
        when,
        `${kind}: ${title}`,
        event.route?.from || event.route?.to
          ? [
              event.route.from && `from ${event.route.from.name}`,
              event.route.to && `to ${event.route.to.name}`,
            ]
              .filter(Boolean)
              .join(' ')
          : event.provider,
        event.cost ? formatMoney(event.cost) : null,
        event.odometer !== null ? `at ${formatDistance(event.odometer, unit)}` : null,
        note || null,
        filed ? `${filed.count} ${filed.count === 1 ? 'attachment' : 'attachments'}` : null,
        price ? `${formatMoney(price.price)} per ${price.per}` : null,
        parts ? `parts: ${parts.map((part) => positionLabel(part.position)).join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint={local ? undefined : 'Opens the entry'}
      index={index}
    >
      {facts.length > 0 ? <FactChips eventType={event.eventType} facts={facts} /> : null}
      {parts ? <PartChips lines={parts} /> : null}
      {local ? (
        local.error ? (
          <View style={styles.failed}>
            <ToneChip tone="destructive" label="Not saved" />
            <Text
              numberOfLines={2}
              style={[typeScale.caption, { flex: 1, color: theme.destructive }]}
            >
              {local.error}
            </Text>
            <PressableScale
              onPress={() => void discard(local.writeId)}
              accessibilityRole="button"
              accessibilityLabel={`Discard ${event.title}`}
              style={[styles.discard, { backgroundColor: theme.destructiveSoft }]}
            >
              <Text style={[typeScale.caption, { color: theme.destructive, fontWeight: '700' }]}>
                Discard
              </Text>
            </PressableScale>
          </View>
        ) : (
          <View style={[styles.syncChip, { backgroundColor: theme.warningSoft }]}>
            <Pulse color={theme.warning} size={6} />
            <Text style={[typeScale.caption, { color: theme.foreground, fontWeight: '600' }]}>
              Waiting to sync
            </Text>
          </View>
        )
      ) : null}
    </LedgerRow>
  );
});

/**
 * What is still on this phone, said plainly, with a way to send it now. It goes by itself when
 * there is signal; the button is for the person standing where the signal just came back.
 */
function SyncStrip({ count }: { count: number }) {
  const theme = useTheme();
  const [sending, setSending] = useState(false);
  return (
    <View style={[styles.syncStrip, { backgroundColor: theme.warningSoft }]}>
      <Pulse color={theme.warning} size={7} />
      <Text style={[typeScale.caption, { flex: 1, color: theme.foreground }]}>
        {count} {count === 1 ? 'change is' : 'changes are'} saved on this phone and will sync when
        there is signal.
      </Text>
      <Button
        label={sending ? 'Syncing' : 'Sync now'}
        size="sm"
        loading={sending}
        onPress={() => {
          setSending(true);
          void flush().finally(() => setSending(false));
        }}
      />
    </View>
  );
}

function DuePlaceholders() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading reminders"
      style={{ gap: spacing.sm }}
    >
      <Skeleton height={118} radius={CARD.md} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Skeleton height={124} radius={CARD.md} style={{ flex: 1 }} />
        <Skeleton height={124} radius={CARD.md} style={{ flex: 1 }} />
      </View>
    </View>
  );
}

/**
 * What the vehicle is going to need. Everything that needs you leads, each on its road; with
 * nothing pressing, the nearest one does, so the tab always opens on what is next. The rest wait
 * as tiles, two to a row, and the last tile adds one.
 */
export function VehiclePlanned({ vehicle }: { vehicle: Vehicle }) {
  const theme = useTheme();
  const surface = useSurface();
  // The same query the feed and the dock read: one request, three readers.
  const activity = useQuery(activityQuery(api, vehicle.id));
  const planned = activity.data?.planned ?? [];
  const urgent = planned.filter(needsYou);
  const lead = urgent.length > 0 ? urgent : planned.slice(0, 1);
  const rest = planned.filter((item) => !lead.includes(item));
  const addPlanned = () => openAdd({ vehicleId: vehicle.id, mode: 'planned' });

  if (activity.isPending) return <DuePlaceholders />;
  if (planned.length === 0) {
    const failed = activity.isError;
    return (
      <View style={[styles.empty, { backgroundColor: surface }]}>
        <Glyph size={30}>{failed ? '📡' : '🗓️'}</Glyph>
        <Text style={[typeScale.headline, { color: theme.foreground }]}>
          {failed ? 'Couldn’t load reminders' : 'Nothing coming up'}
        </Text>
        {failed ? (
          <Button label="Try again" size="sm" onPress={() => void activity.refetch()} />
        ) : (
          <Button
            label="Add a reminder"
            icon="add"
            size="sm"
            variant="primary"
            onPress={addPlanned}
          />
        )}
      </View>
    );
  }

  return (
    <View style={{ gap: spacing.sm }}>
      {lead.map((item) => (
        <DueCard key={plannedKey(item)} item={item} vehicle={vehicle} />
      ))}
      <Pairs>
        {rest.map((item) => (
          <DueTile key={plannedKey(item)} item={item} vehicle={vehicle} />
        ))}
        <PressableScale
          key="add"
          onPress={addPlanned}
          accessibilityRole="button"
          accessibilityLabel="Add a reminder"
          scaleTo={0.97}
          style={[styles.tile, styles.addTile, { borderColor: theme.borderStrong }]}
        >
          <Icon name="add" size={22} color={theme.mutedForeground} />
          <Text style={[styles.addText, { color: theme.mutedForeground }]}>New reminder</Text>
        </PressableScale>
      </Pairs>
    </View>
  );
}

const styles = StyleSheet.create({
  month: { gap: spacing.sm },
  end: { alignItems: 'center', paddingTop: spacing.xs },
  endText: { fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: 0 },
  empty: {
    alignItems: 'center',
    gap: spacing.sm,
    ...leaf('md'),
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl,
  },
  emptyText: { fontWeight: '400', textAlign: 'center', marginBottom: spacing.sm },
  lead: { ...leaf('md'), padding: 14, gap: 12 },
  leadHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  leadTitle: { fontSize: 16, lineHeight: 21, fontWeight: '600', letterSpacing: -0.3 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 3.5 },
  leadDue: { flexShrink: 1, fontSize: 13, lineHeight: 17, fontWeight: '600' },
  // The road: the flag stands on the track, the marker sits across it.
  road: { height: 22, justifyContent: 'flex-end', marginHorizontal: 2 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden', marginBottom: 4 },
  trackFill: { height: '100%', borderRadius: 3 },
  flag: { position: 'absolute', top: 0, marginLeft: -2 },
  now: {
    position: 'absolute',
    bottom: 1,
    width: 12,
    height: 12,
    marginLeft: -6,
    borderRadius: 6,
    borderWidth: 2.5,
  },
  last: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 13,
  },
  lastText: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  keyText: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  keyRound: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tile: { flex: 1, ...leaf('md'), padding: 12, gap: 10, minHeight: 112 },
  tileHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  tileWords: { flex: 1, justifyContent: 'flex-end', gap: 2 },
  tileTitle: { fontSize: 14, lineHeight: 18, fontWeight: '600', letterSpacing: -0.2 },
  tileDue: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  addTile: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  addText: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  syncStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    ...leaf('md'),
    paddingVertical: spacing.sm,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  syncChip: {
    marginTop: 4,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  failed: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 4 },
  discard: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
});
