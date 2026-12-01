import { createContext, useContext, useState, type ComponentProps, type ReactNode } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import type { EventType } from '@vehicle-os/domain';
import { composite, type MonthGroup } from '@vehicle-os/ui';
import { RemoteImage } from '@/components/remote-image';
import { eventEmoji } from '@/lib/emoji';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { DATE_LOCALE, formatMoney, humanise } from '@/lib/format';
import { thinPath, traceOf, type LngLat } from '@/lib/geo';
import { Glyph, Icon, type IconName } from '@/lib/instrument';
import { ledgerDate, monthSpend, type Dated } from '@/lib/ledger';
import { PressableScale, Rise } from '@/lib/motion';
import { figure, spacing, useTheme, type Theme } from '@/lib/theme';
import { Skeleton } from '@/lib/ui';

/*
 * The logbook (user, 2026-12-01: "more modern… better trip locations"): month by month, what each
 * month cost at its head; each day a card of its own under its name — Today, Yesterday, Tuesday,
 * Dec 16 — its entries rows inside it, a hairline between. A row is the kind's mark, what it was
 * over its kind (in the kind's colour) and where, and flush right what it cost and how far the
 * odometer came since the reading before. A trip wears its road as its mark — the GPS trace, or an
 * arc between its ends — and its ends as a journey under it: a copper dot, dashes, an ink square,
 * the places named under each, as the Log dialog's route card draws them.
 *
 * Home's recent activity and a vehicle's Logs are the same parts, so an entry looks the same
 * wherever it is read.
 */

type Money = { amountMinor: number; currency: string };
type Spot = { name: string; latitude: number; longitude: number };
/** A trip's ends and trace, as the API sends them. */
export type Route = {
  from?: Spot | null;
  to?: Spot | null;
  path?: readonly (readonly [number, number])[];
};

/** The kind's mark, and the corner of the card and its rows. */
const MARK = 40;
const CORNER = 18;
/** The rows' inset in their card, and so where the hairline between them starts. */
const INSET = 12;
const GAP = 12;

// Short, both (user, 2026-12-01): "Dec 2026" over "Wed 16".
const MONTH = new Intl.DateTimeFormat(DATE_LOCALE, { month: 'short' });
const WEEKDAY = new Intl.DateTimeFormat(DATE_LOCALE, { weekday: 'short' });

/**
 * A month's heading, short: "Dec", the year quieter, and what it cost flush right.
 * A section's name, not an entry.
 */
export function LedgerMonth({ group }: { group: MonthGroup<Dated> }) {
  const theme = useTheme();
  const [year, month] = group.key.split('-').map(Number) as [number, number];
  const total = monthSpend(group.items);

  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={`${group.label}${total ? `, spent ${formatMoney(total)}` : ''}`}
      style={styles.month}
    >
      <Text numberOfLines={1} style={[styles.monthName, { color: theme.foreground }]}>
        {MONTH.format(new Date(year, month - 1, 1))}
        {/* Its own weight: the font patch dresses each Text alone. */}
        <Text style={[styles.monthYear, { color: theme.mutedForeground }]}> {year}</Text>
      </Text>
      {total ? (
        <Text style={[figure, styles.monthTotal, { color: theme.mutedForeground }]}>
          {formatMoney(total, true)}
        </Text>
      ) : null}
    </View>
  );
}

type Hue =
  'chartRefuel' | 'chartService' | 'chartExpense' | 'chartTrip' | 'primary' | 'destructive';

/**
 * The colour an entry's kind wears: the report group it spends under, as its chart hue — a
 * fill-up is the orange its column is in Stats, a service the blue — copper for owning it (bought,
 * sold, valued), red for an accident. Notes and papers stay neutral.
 */
const HUE: Partial<Record<EventType, Hue>> = {
  PURCHASE: 'primary',
  SALE: 'primary',
  VALUATION: 'primary',
  ACCIDENT: 'destructive',
  CONDITION_CHECK: 'chartService',
  FUEL: 'chartRefuel',
  CHARGE: 'chartRefuel',
  MAINTENANCE: 'chartService',
  REPAIR: 'chartService',
  INSPECTION: 'chartService',
  CLEANING: 'chartService',
  PART_INSTALLED: 'chartService',
  PART_REMOVED: 'chartService',
  INSURANCE: 'chartExpense',
  REGISTRATION: 'chartExpense',
  MODIFICATION: 'chartExpense',
  EXPENSE: 'chartExpense',
  TRIP: 'chartTrip',
};

/** The colour an entry's kind wears, as a theme key; none for the neutral kinds. */
export const kindHue = (eventType: EventType): Hue | undefined => HUE[eventType];

/** What the rows stand on, when it is not the page (nothing provides one at present). */
const Ground = createContext<string | null>(null);

/**
 * The ground a kind's mark and its badge share: its hue at 12% over what it stands on, made solid.
 * The muted grey without a hue.
 */
const kindWash = (theme: Theme, eventType: EventType, ground: string | null) => {
  const hue = HUE[eventType];
  return hue ? composite(`${theme[hue]}1F`, ground ?? theme.background) : theme.muted;
};

/** The kind as its badge says it: the filter's word, the long ones cut to what is read. */
const KIND_LABEL: Partial<Record<EventType, string>> = {
  PART_INSTALLED: 'Part',
  PART_REMOVED: 'Part out',
  CONDITION_CHECK: 'Condition',
  DOCUMENT_ADDED: 'Document',
};

/** The kind in a word, as the filter says it. */
const kindWord = (eventType: EventType) => KIND_LABEL[eventType] ?? humanise(eventType);

/**
 * What an entry is called on its row: its own title, unless that only repeats its kind ("Fuel",
 * filed under Fuel) — then the kind — or a trip's ends, which its journey already says; that trip
 * is "Trip to Islamabad".
 */
export function entryTitle(eventType: EventType, title: string, route?: Route | null): string {
  const plain = title.trim();
  const kind = humanise(eventType);
  const to = route?.to?.name;
  if (
    eventType === 'TRIP' &&
    to &&
    (!plain ||
      plain.toLowerCase() === kind.toLowerCase() ||
      plain === `${route.from?.name ?? ''} → ${to}`)
  ) {
    return `Trip to ${to}`;
  }
  return plain && plain.toLowerCase() !== kind.toLowerCase() ? plain : kind;
}

/**
 * `$1,059.80` → `$1,059` and `.80`; a currency without cents keeps all of it whole, and so does a
 * whole amount — `$34`, not `$34.00` (user asked): the cents are said only when there are some.
 */
export function splitCents(money: Money): [string, string] {
  const full = formatMoney(money);
  const match = /^(.*\d)(\.\d+)(\D*)$/.exec(full);
  if (!match) return [full, ''];
  return /^\.0+$/.test(match[2]!)
    ? [`${match[1]}${match[3]}`, '']
    : [match[1]!, `${match[2]}${match[3]}`];
}

/** What is filed against an entry, for its row: the first picture there is, and how many in all. */
export type Filed = { uri: string | null; cacheKey: string; count: number };

/** Two instants on the same calendar day, in the phone's own zone. */
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

/** A trip's road, as its mark draws it: the trace when it was tracked, else its two ends. */
function roadOf(route: Route | null | undefined): LngLat[] {
  if (!route) return [];
  if (route.path && route.path.length > 1) {
    return thinPath(
      route.path.map(([lng, lat]) => [lng, lat]),
      80,
    );
  }
  return route.from && route.to
    ? [
        [route.from.longitude, route.from.latitude],
        [route.to.longitude, route.to.latitude],
      ]
    : [];
}

/**
 * One entry, as a row of its day's card: the day's name over the card when it is the day's first,
 * and the card's top and foot drawn by its first and last rows, so the parent need only list them.
 * The kind's mark — a trip's road — then what it was over its kind and where; flush right what it
 * cost (or how far a trip went) over what went in and how far the odometer came. Under them a
 * trip's journey, then a peek at what the entry holds: its first attachment and the note's opening.
 * The whole row opens it, a wash under the thumb.
 *
 * `state` is for an entry still on this phone: a dashed amber edge on its mark while it waits for
 * signal, a red one if the server refused it — the row's `children` say which and offer the way out.
 */
export function LedgerRow({
  eventType,
  title,
  occurredAt,
  previousAt,
  meta,
  pinned = false,
  route,
  cost,
  aside,
  trail,
  change,
  note,
  filed,
  state,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  index,
  children,
}: {
  eventType: EventType;
  title: string;
  occurredAt: string;
  /** When the entry above it in its month happened: a day's first entry names the day. */
  previousAt?: string;
  /** After the kind on the second line: where, whose, what for. */
  meta: readonly (string | null | false | undefined)[];
  /** The first of `meta` is a place chosen on the map: a pin says so. */
  pinned?: boolean;
  /** A trip's ends and trace: its mark, and the journey under it. */
  route?: Route | null;
  cost: Money | null;
  /** Said in the cost's place when there is none: a trip's distance, an odometer reading. */
  aside?: string | null;
  /** Under the cost, quieter: what went in. */
  trail?: readonly (string | null | false | undefined)[];
  /** The odometer since the reading before, signed: a rise in green, a drop in red. */
  change?: { text: string; up: boolean } | null;
  /** The note, cut to two lines under the figures. */
  note?: string | null;
  /** Its attachments, as a thumbnail beside the note. */
  filed?: Filed | null;
  state?: 'waiting' | 'failed';
  onPress?: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  /** Position on the page. */
  index: number;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const rest = meta.filter(Boolean).join(' · ');
  const excerpt = note?.replace(/\s+/g, ' ').trim();
  const leadsDay = !previousAt || !sameDay(previousAt, occurredAt);
  const [whole, cents] = cost ? splitCents(cost) : ['', ''];
  const under = (trail ?? []).filter((part): part is string => Boolean(part));
  const hue = HUE[eventType];
  const surface = useSurface();
  const trace = eventType === 'TRIP' ? traceOf(roadOf(route), MARK, 8) : null;
  const ends = route?.from || route?.to ? route : null;

  return (
    <Rise index={Math.min(index, 8)}>
      {leadsDay ? <DayName occurredAt={occurredAt} /> : null}
      <PressableScale
        onPress={
          onPress
            ? () => {
                onPress();
              }
            : undefined
        }
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : 'text'}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        scaleTo={0.985}
        style={[
          styles.card,
          { backgroundColor: pressed ? theme.muted : surface },
          leadsDay ? null : styles.next,
        ]}
      >
        <Ground.Provider value={surface}>
          <View style={styles.row}>
            {trace ? (
              <RoadMark trace={trace} state={state} />
            ) : (
              <KindMark eventType={eventType} state={state} />
            )}
            <View style={styles.body}>
              <View style={styles.columns}>
                <View style={styles.left}>
                  <Text numberOfLines={2} style={[styles.title, { color: theme.foreground }]}>
                    {title}
                  </Text>
                  <View style={styles.facts}>
                    <Text
                      numberOfLines={1}
                      style={[styles.kind, { color: hue ? theme[hue] : theme.mutedForeground }]}
                    >
                      {kindWord(eventType)}
                    </Text>
                    {rest ? (
                      // Onto a line of its own rather than cut to a letter beside a long kind.
                      <View style={styles.where}>
                        {/* A pin is separator enough, and leads a wrapped line cleanly. */}
                        {pinned ? (
                          <Icon name="location-outline" size={11} color={theme.mutedForeground} />
                        ) : (
                          <View style={[styles.factDot, { backgroundColor: theme.borderStrong }]} />
                        )}
                        <Text
                          numberOfLines={1}
                          style={[styles.meta, { color: theme.mutedForeground }]}
                        >
                          {rest}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                {/*
                 * The figures, flush right: the cost in the web's mono, cents a size down beside it —
                 * side by side rather than nested, so a phone cannot dress them differently — then
                 * what went in and how far the odometer came, green, or red where it went down.
                 */}
                <View style={styles.right}>
                  {cost ? (
                    <View style={styles.amount}>
                      <Text style={[figure, styles.cost, { color: theme.foreground }]}>
                        {whole}
                      </Text>
                      {cents ? (
                        <Text style={[figure, styles.cents, { color: theme.mutedForeground }]}>
                          {cents}
                        </Text>
                      ) : null}
                    </View>
                  ) : aside ? (
                    <Text style={[figure, styles.cost, { color: theme.foreground }]}>{aside}</Text>
                  ) : null}
                  {under.length > 0 || change ? (
                    <View style={styles.trailRow}>
                      {under.map((part, place) => (
                        <Text
                          key={place}
                          style={[figure, styles.trail, { color: theme.mutedForeground }]}
                        >
                          {place > 0 ? '· ' : ''}
                          {part}
                        </Text>
                      ))}
                      {change ? (
                        <Text
                          style={[
                            figure,
                            styles.trail,
                            styles.change,
                            { color: change.up ? theme.success : theme.destructive },
                          ]}
                        >
                          {change.text}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </View>
              {excerpt || filed ? (
                <View style={styles.peek}>
                  {filed ? (
                    <View
                      style={[
                        styles.thumb,
                        { backgroundColor: theme.muted, borderColor: theme.border },
                      ]}
                    >
                      <RemoteImage
                        uri={filed.uri}
                        cacheKey={filed.cacheKey}
                        style={StyleSheet.absoluteFill}
                        contentFit="cover"
                        transition={150}
                        accessibilityIgnoresInvertColors
                        fallback={
                          <Icon
                            name="document-text-outline"
                            size={16}
                            color={theme.mutedForeground}
                          />
                        }
                      />
                      {filed.count > 1 ? (
                        <View style={styles.thumbCount}>
                          <Text style={[figure, styles.thumbCountText]}>{filed.count}</Text>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  <Text numberOfLines={2} style={[styles.note, { color: theme.mutedForeground }]}>
                    {excerpt ||
                      `${filed!.count} ${filed!.count === 1 ? 'attachment' : 'attachments'}`}
                  </Text>
                </View>
              ) : null}
              {children}
            </View>
          </View>
          {/* A trip is a ticket: torn along a perforation, its journey on the stub. */}
          {ends ? (
            <>
              <Perforation />
              <View style={styles.stub}>
                <Journey from={ends.from?.name} to={ends.to?.name} />
              </View>
            </>
          ) : null}
        </Ground.Provider>
      </PressableScale>
    </Rise>
  );
}

/**
 * What the cards are made of: a soft fill a shade off the page, no outline (user, 2026-12-01: "remove
 * separator… separate them properly") — at night the resting card. Solid, so a kind's wash can be
 * laid over it.
 */
function useSurface() {
  const theme = useTheme();
  return theme.dark ? theme.card : composite(`${theme.muted}A6`, theme.background);
}

/**
 * A day over its cards, short: "Wed 16" — the weekday quiet, the date in ink, the month already
 * over it — or Today, in copper, and Yesterday.
 */
function DayName({ occurredAt }: { occurredAt: string }) {
  const theme = useTheme();
  const date = new Date(occurredAt);
  const said = ledgerDate(occurredAt);
  if (said === 'Today' || said === 'Yesterday') {
    return (
      <Text
        accessibilityRole="header"
        style={[styles.dayName, { color: said === 'Today' ? theme.primary : theme.foreground }]}
      >
        {said}
      </Text>
    );
  }
  return (
    <Text accessibilityRole="header" style={[styles.dayName, { color: theme.mutedForeground }]}>
      {WEEKDAY.format(date)}
      {/* Its own weight: the font patch dresses each Text alone. */}
      <Text style={[styles.dayDate, { color: theme.foreground }]}> {date.getDate()}</Text>
    </Text>
  );
}

/**
 * The tear between a ticket's head and its stub: a dotted line, and a notch bitten out of each edge
 * in the colour of what the card stands on (`ground`; the page by default) — the card clips the
 * half of each that would stand outside it. The route card in the Log dialog tears the same way.
 */
export function Perforation({ ground }: { ground?: string }) {
  const theme = useTheme();
  const bite = ground ?? theme.background;
  return (
    <View
      style={styles.perforation}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.notch, styles.notchLeft, { backgroundColor: bite }]} />
      <Svg style={styles.tear} height={2}>
        <Line
          x1="0"
          x2="100%"
          y1={1}
          y2={1}
          stroke={theme.border}
          strokeWidth={1.5}
          strokeDasharray="1 5"
          strokeLinecap="round"
        />
      </Svg>
      <View style={[styles.notch, styles.notchRight, { backgroundColor: bite }]} />
    </View>
  );
}

/** A state's edge round a mark: waiting amber and dashed, refused red. */
function StateEdge({ state }: { state?: 'waiting' | 'failed' }) {
  const theme = useTheme();
  if (!state) return null;
  return (
    <Svg style={StyleSheet.absoluteFill} width={MARK} height={MARK}>
      <Rect
        x={0.75}
        y={0.75}
        width={MARK - 1.5}
        height={MARK - 1.5}
        rx={12}
        fill="none"
        stroke={state === 'failed' ? theme.destructive : theme.warning}
        strokeWidth={1.5}
        strokeDasharray={state === 'waiting' ? '3 2.5' : undefined}
      />
    </Svg>
  );
}

/** The kind's glyph on a tile washed in its colour. */
function KindMark({ eventType, state }: { eventType: EventType; state?: 'waiting' | 'failed' }) {
  const theme = useTheme();
  const ground = useContext(Ground);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // Washed over the card it sits on, not the page under the card.
      style={[styles.mark, { backgroundColor: kindWash(theme, eventType, ground) }]}
    >
      <StateEdge state={state} />
      <Glyph size={21}>{eventEmoji(eventType)}</Glyph>
    </View>
  );
}

/**
 * A trip's road as its mark, like a map's corner (user, 2026-12-01): on the muted tile with a faint
 * grid of dots, the trace in copper, a copper dot where it set off and an ink square where it ended.
 */
function RoadMark({
  trace,
  state,
}: {
  trace: NonNullable<ReturnType<typeof traceOf>>;
  state?: 'waiting' | 'failed';
}) {
  const theme = useTheme();
  // A patch of map: the page's own ground by day, the muted at night.
  const surface = theme.dark ? theme.muted : theme.background;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.mark, { backgroundColor: surface }]}
    >
      <Svg width={MARK} height={MARK}>
        {[1, 2, 3].flatMap((column) =>
          [1, 2, 3].map((row) => (
            <Circle
              key={`${column}-${row}`}
              cx={(column * MARK) / 4}
              cy={(row * MARK) / 4}
              r={0.9}
              fill={theme.mutedForeground}
              opacity={0.3}
            />
          )),
        )}
        <Path
          d={trace.d}
          fill="none"
          stroke={theme.primary}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle
          cx={trace.start[0]}
          cy={trace.start[1]}
          r={3.25}
          fill={theme.primary}
          stroke={surface}
          strokeWidth={1.5}
        />
        <Rect
          x={trace.end[0] - 3.25}
          y={trace.end[1] - 3.25}
          width={6.5}
          height={6.5}
          rx={1.5}
          fill={theme.foreground}
          stroke={surface}
          strokeWidth={1.5}
        />
      </Svg>
      <StateEdge state={state} />
    </View>
  );
}

/**
 * A trip's ends as a journey, the Log dialog's route card laid on its side: a copper dot where it
 * set off, dashes, an ink square where it ended, each place named under its end.
 */
function Journey({ from, to }: { from?: string; to?: string }) {
  const theme = useTheme();
  return (
    <View style={styles.journey}>
      <View style={styles.journeyLine}>
        <View style={[styles.journeyStart, { backgroundColor: theme.primary }]} />
        <Svg style={styles.journeyDash} height={2}>
          <Line
            x1="0"
            x2="100%"
            y1={1}
            y2={1}
            stroke={theme.borderStrong}
            strokeWidth={1.5}
            strokeDasharray="3 4"
          />
        </Svg>
        <View style={[styles.journeyEnd, { backgroundColor: theme.foreground }]} />
      </View>
      <View style={styles.journeyNames}>
        <Text numberOfLines={1} style={[styles.journeyName, { color: theme.foreground }]}>
          {from ?? 'Start'}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.journeyName, styles.journeyTo, { color: theme.foreground }]}
        >
          {to ?? 'End'}
        </Text>
      </View>
    </View>
  );
}

/**
 * An entry's kind as its glyph alone — no colour behind it (user asked): the Fluent art carries the
 * kind. An entry's own screen wears it large. A state still rings it: waiting amber and dashed,
 * refused red.
 */
export function KindDisc({
  eventType,
  size = MARK,
  state,
  ground = 'transparent',
  style,
}: {
  eventType: EventType;
  size?: number;
  state?: 'waiting' | 'failed';
  /** What it is cut out of. */
  ground?: string;
  style?: ComponentProps<typeof Animated.View>['style'];
}) {
  const theme = useTheme();
  const edge = state === 'failed' ? theme.destructive : state === 'waiting' ? theme.warning : null;
  const r = size / 2;
  return (
    <Animated.View
      style={[
        {
          width: size,
          height: size,
          borderRadius: r,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: ground,
        },
        style,
      ]}
    >
      {edge ? (
        <Svg style={StyleSheet.absoluteFill} width={size} height={size}>
          <Circle
            cx={r}
            cy={r}
            r={r - 0.75}
            fill="none"
            stroke={edge}
            strokeWidth={1.5}
            strokeDasharray={state === 'waiting' ? '3 2.5' : undefined}
          />
        </Svg>
      ) : null}
      <Glyph size={Math.round(size * 0.66)}>{eventEmoji(eventType)}</Glyph>
    </Animated.View>
  );
}

/**
 * The kind, as a badge: a dot of its hue and its name in small capitals, on a wash of the same hue.
 * The words stay in ink — the hue is only the dot and the wash — so it reads in both themes.
 */
export function KindBadge({ eventType }: { eventType: EventType }) {
  const theme = useTheme();
  const ground = useContext(Ground);
  const hue = HUE[eventType];
  const tint = hue ? theme[hue] : null;
  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: kindWash(theme, eventType, ground),
          borderColor: tint ? `${tint}38` : theme.border,
        },
      ]}
    >
      <View style={[styles.badgeDot, { backgroundColor: tint ?? theme.mutedForeground }]} />
      <Text numberOfLines={1} style={[styles.badgeText, { color: theme.foreground }]}>
        {kindWord(eventType).toUpperCase()}
      </Text>
    </View>
  );
}

/** The logbook before it loads: a day's card, only the words waiting. */
export function LedgerPlaceholder({ rows = 4 }: { rows?: number }) {
  const surface = useSurface();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading activity">
      <Skeleton width={110} height={11} style={styles.dayName} />
      {Array.from({ length: rows }, (_, index) => (
        <View
          key={index}
          style={[styles.card, { backgroundColor: surface }, index > 0 ? styles.next : null]}
        >
          <View style={styles.row}>
            <Skeleton width={MARK} height={MARK} radius={12} />
            <View style={[styles.body, { gap: 7, paddingTop: 4 }]}>
              <Skeleton width="52%" height={12} />
              <Skeleton width="34%" height={10} />
            </View>
          </View>
        </View>
      ))}
    </View>
  );
}

/** The entry's kind as its glyph on a tile — the web's `KindIcon`. */
export function KindIcon({
  emoji,
  size = 32,
  tint,
}: {
  emoji: string;
  size?: number;
  /** The tile's fill, when a state (late, soon) colours it. */
  tint?: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.36),
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: tint ?? theme.muted,
      }}
    >
      <Glyph size={Math.round(size * 0.59)}>{emoji}</Glyph>
    </View>
  );
}

const QUANTITY = /^\s*(\d[\d.,]*\s?(?:l|kwh|gal))\b[\s,;·—-]*/i;

/**
 * A fill's quantity from the front of its note — where the quick entry puts it — and what is left
 * of the note: the web's `fillQuantity`, so "40 L" stands as a fact on both.
 */
/**
 * A row's figures as small chips under it, washed in its kind's colour — a fill's litres, what one
 * cost and how far it went. Only the figures there are.
 */
export function FactChips({
  eventType,
  facts,
}: {
  eventType: EventType;
  /** `aside`: a figure said in passing inside the chip, after its own — a fill's price per unit. */
  facts: readonly {
    icon: IconName;
    text: string;
    aside?: string;
  }[];
}) {
  const theme = useTheme();
  const hue = HUE[eventType];
  const tint = hue ? theme[hue] : null;
  return (
    <View style={styles.factChips}>
      {facts.map((fact) => (
        <View
          key={fact.icon}
          style={[styles.factChip, { backgroundColor: tint ? `${tint}1A` : theme.muted }]}
        >
          <Icon name={fact.icon} size={11} color={tint ?? theme.mutedForeground} />
          <Text
            numberOfLines={1}
            style={[figure, styles.factChipText, { color: theme.foreground }]}
          >
            {fact.text}
          </Text>
          {fact.aside ? (
            <Text
              numberOfLines={1}
              style={[figure, styles.factChipAside, { color: theme.mutedForeground }]}
            >
              {fact.aside}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}

export function fillQuantity(eventType: EventType, note: string | null) {
  const match = eventType === 'FUEL' || eventType === 'CHARGE' ? QUANTITY.exec(note ?? '') : null;
  return match
    ? { quantity: match[1]!.replace(/kwh$/i, 'kWh'), rest: note!.slice(match[0].length).trim() }
    : { quantity: null, rest: note?.trim() ?? '' };
}

const styles = StyleSheet.create({
  month: {
    minHeight: 26,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: 2,
  },
  monthName: {
    flex: 1,
    minWidth: 0,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  monthYear: { fontSize: 17, lineHeight: 22, fontWeight: '500', letterSpacing: -0.3 },
  monthTotal: { fontSize: 12.5, lineHeight: 16, fontWeight: '600', letterSpacing: 0 },
  // The day over its cards, on their inner edge.
  dayName: {
    marginTop: 18,
    marginBottom: 8,
    marginLeft: 4,
    fontSize: 13,
    lineHeight: 17,
    fontWeight: '600',
    letterSpacing: 0,
  },
  dayDate: { fontSize: 13, lineHeight: 17, fontWeight: '700', letterSpacing: 0 },
  // Each entry its own card, apart from the next (user, 2026-12-01): no outline, no rule.
  card: { borderRadius: CORNER, borderCurve: 'continuous', overflow: 'hidden' },
  next: { marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: GAP, padding: INSET },
  perforation: { height: 20, flexDirection: 'row', alignItems: 'center' },
  tear: { flex: 1, marginHorizontal: 6 },
  notch: { width: 20, height: 20, borderRadius: 10 },
  notchLeft: { marginLeft: -10 },
  notchRight: { marginRight: -10 },
  stub: { paddingHorizontal: INSET + 2, paddingTop: 2, paddingBottom: INSET + 2 },
  mark: {
    width: MARK,
    height: MARK,
    borderRadius: 12,
    borderCurve: 'continuous',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { flex: 1, minWidth: 0, gap: 8 },
  columns: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  left: { flex: 1, minWidth: 0, gap: 3, paddingTop: 1 },
  right: { flexShrink: 0, alignItems: 'flex-end', gap: 2, paddingTop: 1 },
  title: { fontSize: 14.5, lineHeight: 19, fontWeight: '600', letterSpacing: -0.2 },
  facts: {
    minWidth: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 5,
    rowGap: 1,
  },
  where: { flexShrink: 1, minWidth: 76, flexDirection: 'row', alignItems: 'center', gap: 5 },
  kind: { flexShrink: 0, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  factDot: { width: 3, height: 3, borderRadius: 1.5 },
  meta: { flexShrink: 1, minWidth: 0, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  // The web's entry amount: `font-mono text-sm font-semibold tabular-nums`.
  cost: { fontSize: 14, lineHeight: 19, fontWeight: '600', letterSpacing: -0.3 },
  amount: { flexDirection: 'row', alignItems: 'baseline' },
  cents: { fontSize: 10.5, lineHeight: 19, fontWeight: '600', letterSpacing: -0.2 },
  trailRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  trail: { fontSize: 11, lineHeight: 16, fontWeight: '500', letterSpacing: -0.2 },
  change: { fontWeight: '600' },
  journey: { gap: 5, paddingRight: 2 },
  journeyLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  journeyStart: { width: 8, height: 8, borderRadius: 4 },
  journeyDash: { flex: 1 },
  journeyEnd: { width: 8, height: 8, borderRadius: 2 },
  journeyNames: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  journeyName: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  journeyTo: { textAlign: 'right' },
  peek: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  thumb: {
    width: 36,
    height: 36,
    borderRadius: 9,
    // A white receipt on the white card still has an edge.
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // On the picture itself, so it reads on any photo in either theme.
  thumbCount: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    minWidth: 14,
    height: 14,
    paddingHorizontal: 3,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000000A6',
  },
  thumbCountText: { color: '#FFFFFF', fontSize: 9, lineHeight: 11, fontWeight: '700' },
  note: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, fontWeight: '400' },
  factChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  factChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 6,
    maxWidth: '100%',
  },
  factChipText: {
    flexShrink: 1,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  // A fill's price per unit, after its litres: a size down and muted, said rather than shown.
  factChipAside: { flexShrink: 0, fontSize: 9, lineHeight: 14, fontWeight: '500' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 14,
    paddingHorizontal: 4,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  badgeDot: { width: 4, height: 4, borderRadius: 2 },
  badgeText: { fontSize: 7.5, lineHeight: 10, fontWeight: '700', letterSpacing: 0.4 },
});
