import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Fragment, useRef } from 'react';
import {
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, Line, RadialGradient, Rect, Stop } from 'react-native-svg';
import type {
  VehicleActivity,
  VehicleDocument,
  VehicleEvent,
  VehiclePhoto,
} from '@vehicle-os/contracts';
import {
  activityQuery,
  documentsQuery,
  eventQuery,
  photosQuery,
  queryKeys,
  vehicleQuery,
} from '@vehicle-os/api-client/react';
import type { EventType } from '@vehicle-os/domain';
import { odometerDeltas } from '@vehicle-os/ui';
import { EntryParts } from '@/components/parts-kit';
import { markOf, PlaceMap, type MapMark } from '@/components/place-map';
import { photoKey, RemoteImage } from '@/components/remote-image';
import { HeaderKey } from '@/components/settings-kit';
import {
  fillQuantity,
  KindBadge,
  KindDisc,
  kindHue,
  kindWord,
  splitCents,
} from '@/components/timeline';
import { api } from '@/lib/api';
import { fileParams, pickPhoto } from '@/lib/file-picker';
import { DATE_LOCALE, formatDistance, formatMoney, humanise } from '@/lib/format';
import { Icon, type IconName } from '@/lib/instrument';
import { economy, quantityParts, sincePrevious, spendWindow, unitPrice } from '@/lib/ledger';
import { Pop, PressableScale, Rise } from '@/lib/motion';
import { cardSurface, figure, leaf, radius, spacing, typeScale, useTheme } from '@/lib/theme';
import { Empty, Skeleton } from '@/lib/ui';
import { dialog, FAILED } from '@/lib/dialog';
import { useLocalQuery } from '@/lib/local-query';
import { deleteEvent, flush } from '@/lib/offline';

/**
 * One entry, in full, on one page (user, 2026-12-02: no tabs). What it was and what it cost first,
 * large; then each figure drawn as the thing it is read off: a fill as the pump's face, the odometer
 * on its drums, the rest as pills; where it happened as a map with the place rising over its foot;
 * the parts as a rail of cards; the note as a quote; how it compares with the last of its kind; and
 * what is filed against it. The stack's own header carries the way back, share and delete.
 */

const DISC = 64;
/**
 * How far the kind's light reaches round the disc. It is spent by 85% of the way out, and the hero
 * stands far enough under the header for that to fit: the page's top would cut it otherwise.
 */
const HALO = 140;
/** How tall the spend bars stand at their dearest. */
const BARS = 64;

const FULL_DATE = new Intl.DateTimeFormat(DATE_LOCALE, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const SHORT_DATE = new Intl.DateTimeFormat(DATE_LOCALE, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const BAR_DATE = new Intl.DateTimeFormat(DATE_LOCALE, { month: 'short', day: 'numeric' });

/** One of a kind, as a sentence says it: "since the last fill-up". */
const NOUN: Partial<Record<EventType, string>> = {
  FUEL: 'fill-up',
  CHARGE: 'charge',
  MAINTENANCE: 'service',
  REPAIR: 'repair',
  INSPECTION: 'inspection',
  CLEANING: 'wash',
  TRIP: 'trip',
};
const noun = (kind: EventType) => NOUN[kind] ?? `${humanise(kind).toLowerCase()} entry`;

/**
 * The row that opened this screen is already on the phone, in one of the logbook's pages: drawn
 * from there at once, then settled by the entry's own fetch — no blank screen between a tap and
 * what was tapped.
 */
function fromLogbook(queryClient: QueryClient, vehicleId: string, id: string) {
  const pages = queryClient.getQueriesData<VehicleActivity>({
    queryKey: queryKeys.activity(vehicleId),
  });
  for (const [, page] of pages) {
    // The older pages are an infinite query under the same key, shaped differently.
    const hit = page?.done?.data?.find((event) => event.id === id);
    if (hit) return hit;
  }
  return undefined;
}

export default function EventScreen() {
  const { id, vehicleId } = useLocalSearchParams<{ id: string; vehicleId: string }>();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const scroller = useRef<ScrollViewInstance>(null);

  const event = useLocalQuery({
    ...eventQuery(api, vehicleId, id),
    placeholderData: () => fromLogbook(queryClient, vehicleId, id),
  });
  const data = event.data;
  const kind = data?.eventType;
  const vehicle = useLocalQuery(vehicleQuery(api, vehicleId));
  const photos = useQuery(photosQuery(api, vehicleId));
  const documents = useQuery(documentsQuery(api, vehicleId));
  // The logbook as Logs reads it, for the reading before this one: what the row said.
  const logbook = useLocalQuery(activityQuery(api, vehicleId));
  // The same kind, for what has passed since the last one and how this one compares.
  const sameKind = useLocalQuery({
    ...activityQuery(api, vehicleId, { eventType: kind ? [kind] : [] }),
    enabled: Boolean(kind),
  });

  // Filed against this entry, rather than merely belonging to the same vehicle.
  const attachedPhotos = (photos.data ?? []).filter((photo) => photo.eventId === id);
  const attachedDocuments = (documents.data?.data ?? []).filter(
    (document) => document.eventId === id,
  );

  const kindName = data ? kindWord(data.eventType) : '';
  const titled =
    data !== undefined &&
    data.title.trim() !== '' &&
    // "Fuel" as a title is the kind's raw name, as untitled as "Fill-up".
    ![kindName, humanise(data.eventType)].some(
      (word) => word.toLowerCase() === data.title.trim().toLowerCase(),
    );
  const title = data ? (titled ? data.title : kindName) : '';
  const hue = kind ? kindHue(kind) : undefined;
  const tint = hue ? theme[hue] : null;
  const delta = data ? (odometerDeltas(logbook.data?.done.data ?? []).get(data.id) ?? null) : null;
  const same = sameKind.data?.done.data ?? [];

  const attach = async (source: 'camera' | 'library') => {
    try {
      const file = await pickPhoto(source);
      if (file) {
        router.push({
          pathname: '/add/photo',
          params: { vehicleId, eventId: id, ...fileParams(file) },
        });
      }
    } catch (error) {
      dialog('Could not open photos', (error as Error).message, undefined, FAILED);
    }
  };

  const addPhoto = () =>
    dialog(
      'Add a photo',
      undefined,
      [
        { text: 'Take a photo', onPress: () => void attach('camera') },
        { text: 'Choose from library', onPress: () => void attach('library') },
        { text: 'Cancel', style: 'cancel' },
      ],
      { icon: 'camera-outline' },
    );

  const remove = () => {
    dialog(`Delete "${title || 'this entry'}"?`, 'Its cost leaves the totals too.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          /*
           * Queued like every other change: it leaves the logbook, the totals and this screen now,
           * and the server when there is signal. An entry not yet sent is simply withdrawn.
           */
          void deleteEvent(vehicleId, id)
            .then(() => {
              void flush();
              router.back();
            })
            .catch((error: unknown) =>
              dialog('Could not delete it', (error as Error).message, undefined, FAILED),
            );
        },
      },
    ]);
  };

  // A bill sent on as words: to whoever shares the car, the accountant, the garage.
  const share = () => {
    if (!data) return;
    const { quantity, rest } = fillQuantity(data.eventType, data.description);
    void Share.share({
      message: [
        data.cost ? `${title} — ${formatMoney(data.cost)}` : title,
        [FULL_DATE.format(new Date(data.occurredAt)), data.provider].filter(Boolean).join(' · '),
        [
          vehicle.data?.displayName,
          data.odometer !== null ? formatDistance(data.odometer, data.odometerUnit) : null,
          quantity,
        ]
          .filter(Boolean)
          .join(' · '),
        rest || null,
      ]
        .filter(Boolean)
        .join('\n'),
    }).catch(() => undefined);
  };

  // Another entry of the kind, from its bar or the last one's date: the screen turns to it in place.
  const open = (next: string) => {
    router.setParams({ id: next });
    scroller.current?.scrollTo({ y: 0, animated: true });
  };

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/*
       * The app's header, as every pushed screen wears it: part of the page, not floating over it
       * (user asked). No title — the hero names the entry; share and delete are its round keys.
       */}
      <Stack.Screen
        options={{
          title: '',
          headerRight: () =>
            data ? (
              <>
                <HeaderKey icon="share-outline" label="Share this entry" onPress={share} />
                <HeaderKey
                  icon="trash-outline"
                  label="Delete this entry"
                  color={theme.destructive}
                  onPress={remove}
                />
              </>
            ) : null,
        }}
      />
      {event.isError ? (
        <Empty title="Entry not found" description="It may have been deleted." />
      ) : (
        <ScrollView
          ref={scroller}
          contentContainerStyle={[
            styles.page,
            { paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xl },
          ]}
        >
          {data ? (
            // Keyed, so turning to another entry plays its arrival again.
            <View key={data.id} style={styles.content}>
              <Hero event={data} title={title} titled={titled} glow={tint ?? theme.primary} />
              <Readout event={data} delta={delta} tint={tint ?? theme.primary} />
              <Whereabouts event={data} />
              <EntryParts
                vehicleId={vehicleId}
                eventId={data.id}
                index={5}
                label={<Label icon="construct-outline">Parts & fluids</Label>}
              />
              <Note event={data} tint={tint ?? theme.primary} />
              <Context event={data} sameKind={same} tint={tint ?? theme.foreground} onOpen={open} />
              <Attachments
                photos={attachedPhotos}
                documents={attachedDocuments}
                vehicleId={vehicleId}
                onAdd={addPhoto}
              />
              <Record event={data} vehicleName={vehicle.data?.displayName} />
            </View>
          ) : (
            <Placeholder />
          )}
        </ScrollView>
      )}
    </View>
  );
}

/**
 * The kind's light round its disc — tight, so the page stays white and the gradient is too short to
 * band; it blooms with the disc as it arrives.
 */
function Halo({ color }: { color: string }) {
  const theme = useTheme();
  return (
    <Svg
      pointerEvents="none"
      width={HALO}
      height={HALO}
      style={styles.halo}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <RadialGradient id="entry-halo" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={theme.dark ? 0.34 : 0.26} />
          <Stop offset="0.45" stopColor={color} stopOpacity={theme.dark ? 0.1 : 0.08} />
          <Stop offset="0.85" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width={HALO} height={HALO} fill="url(#entry-halo)" />
    </Svg>
  );
}

/**
 * What it was and what it cost, as a receipt's head: the kind's disc — the one its row wears in
 * Logs, grown — the name, the amount in the figures' mono with its cents quieter, then the kind
 * and the day.
 */
function Hero({
  event,
  title,
  titled,
  glow,
}: {
  event: VehicleEvent;
  title: string;
  /** Whether the title is the entry's own: one that is only the kind's word needs no badge. */
  titled: boolean;
  glow: string;
}) {
  const theme = useTheme();
  const [whole, cents] = event.cost ? splitCents(event.cost) : ['', ''];
  // Nothing paid: a trip's headline is how far it went.
  const distance =
    !event.cost && event.trip ? formatDistance(event.trip.distance, event.odometerUnit) : null;
  const day = FULL_DATE.format(new Date(event.occurredAt));
  return (
    <View
      accessible
      accessibilityLabel={[
        title,
        humanise(event.eventType),
        event.cost ? formatMoney(event.cost) : distance,
        day,
      ]
        .filter(Boolean)
        .join(', ')}
      style={styles.hero}
    >
      <Pop style={styles.disc}>
        <Halo color={glow} />
        <KindDisc eventType={event.eventType} size={DISC} />
      </Pop>
      <Rise index={1} style={styles.heroText}>
        <Text numberOfLines={2} style={[styles.title, { color: theme.foreground }]}>
          {title}
        </Text>
        {event.cost ? (
          // Side by side, not nested: a nested figure can be dressed differently on a phone.
          <View style={styles.amount}>
            <Text style={[figure, styles.whole, { color: theme.foreground }]}>{whole}</Text>
            {cents ? (
              <Text style={[figure, styles.cents, { color: theme.mutedForeground }]}>{cents}</Text>
            ) : null}
          </View>
        ) : distance ? (
          <Text style={[figure, styles.whole, { color: theme.foreground }]}>{distance}</Text>
        ) : null}
      </Rise>
      <Rise index={2} style={styles.heroMeta}>
        {titled ? <KindBadge eventType={event.eventType} /> : null}
        <Icon name="calendar-outline" size={12} color={theme.mutedForeground} />
        <Text style={[figure, styles.heroDate, { color: theme.mutedForeground }]}>{day}</Text>
        {event.provider ? (
          <View style={styles.heroPlace}>
            <Icon name="location-outline" size={12} color={theme.mutedForeground} />
            <Text
              numberOfLines={1}
              style={[styles.heroDate, styles.heroPlaceText, { color: theme.mutedForeground }]}
            >
              {event.provider}
            </Text>
          </View>
        ) : null}
      </Rise>
    </View>
  );
}

/**
 * The entry's figures, each drawn as the thing it is read off (user, 2026-12-02: "not a generic
 * grid"): a fill as the pump's face, the odometer on its drums with how far since the reading
 * before, and the rest (the place, the engine's hours, a trip's purpose and claim) as pills that
 * wrap. Only what is there is drawn.
 */
function Readout({
  event,
  delta,
  tint,
}: {
  event: VehicleEvent;
  delta: number | null;
  tint: string;
}) {
  const theme = useTheme();
  const { quantity } = fillQuantity(event.eventType, event.description);
  const fill = quantityParts(quantity);
  const unit = event.odometerUnit === 'MI' ? 'mi' : 'km';

  const pills: { icon: IconName; label: string; value: string }[] = [];
  if (event.engineHours !== null) {
    pills.push({
      icon: 'time-outline',
      label: 'Engine',
      value: `${event.engineHours.toLocaleString()} h`,
    });
  }
  if (event.trip) {
    pills.push({
      icon: 'briefcase-outline',
      label: 'Purpose',
      value: humanise(event.trip.purpose),
    });
    // The hero already says the distance when nothing was paid.
    if (event.cost) {
      pills.push({
        icon: 'navigate-outline',
        label: 'Distance',
        value: formatDistance(event.trip.distance, event.odometerUnit),
      });
    }
    if (event.trip.deduction) {
      pills.push({
        icon: 'receipt-outline',
        label: 'Deduction',
        value: event.trip.rate
          ? `${formatMoney(event.trip.deduction)} · ${formatMoney(event.trip.rate)}/${unit}`
          : formatMoney(event.trip.deduction),
      });
    }
  }
  if (!fill && event.odometer === null && pills.length === 0) return null;

  return (
    <Rise index={3} style={styles.readout}>
      {fill || event.odometer !== null ? (
        <View style={styles.tiles}>
          {fill ? <Pump event={event} quantity={quantity} fill={fill} tint={tint} /> : null}
          {event.odometer !== null ? (
            <Reading odometer={event.odometer} unit={event.odometerUnit} delta={delta} />
          ) : null}
        </View>
      ) : null}
      {pills.length > 0 ? (
        <View style={styles.pills}>
          {pills.map((pill) => (
            <View
              key={pill.label}
              accessible
              accessibilityLabel={`${pill.label}, ${pill.value}`}
              style={[styles.pill, { backgroundColor: theme.dark ? theme.card : theme.muted }]}
            >
              <Icon name={pill.icon} size={14} color={theme.mutedForeground} />
              <Text style={[styles.pillLabel, { color: theme.mutedForeground }]}>{pill.label}</Text>
              <Text numberOfLines={1} style={[styles.pillValue, { color: theme.foreground }]}>
                {pill.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </Rise>
  );
}

/**
 * A fill as the pump's face reads it: how much went in and what a unit of it cost, side by side in
 * big figures on the kind's wash, a times sign between them. The hero above is what they come to.
 */
/**
 * A fill as a tile on the kind's wash: how much went in, large, and what a unit of it cost under it.
 */
function Pump({
  event,
  quantity,
  fill,
  tint,
}: {
  event: VehicleEvent;
  quantity: string | null;
  fill: { amount: number; unit: string };
  tint: string;
}) {
  const theme = useTheme();
  const price = unitPrice(event.cost, quantity);
  const charge = event.eventType === 'CHARGE';
  const amount = new Intl.NumberFormat(DATE_LOCALE, { maximumFractionDigits: 2 }).format(
    fill.amount,
  );
  return (
    <View
      accessible
      accessibilityLabel={[
        `${charge ? 'Charged' : 'Filled'} ${amount} ${fill.unit}`,
        price ? `at ${formatMoney(price.price)} per ${price.per}` : null,
      ]
        .filter(Boolean)
        .join(', ')}
      style={[styles.tile, { backgroundColor: `${tint}14` }]}
    >
      <Text style={[styles.tileLabel, { color: tint }]}>{charge ? 'CHARGED' : 'FILLED'}</Text>
      <View style={styles.tileLine}>
        <Text numberOfLines={1} style={[figure, styles.tileFigure, { color: theme.foreground }]}>
          {amount}
        </Text>
        <Text style={[styles.tileUnit, { color: theme.mutedForeground }]}>{fill.unit}</Text>
      </View>
      {price ? (
        <Text numberOfLines={1} style={[figure, styles.tileFoot, { color: theme.mutedForeground }]}>
          {formatMoney(price.price)} / {price.per}
        </Text>
      ) : null}
    </View>
  );
}

/** The odometer as a tile: the reading, large, and how far it moved since the one before. */
function Reading({
  odometer,
  unit,
  delta,
}: {
  odometer: number;
  unit: VehicleEvent['odometerUnit'];
  delta: number | null;
}) {
  const theme = useTheme();
  const up = delta !== null && delta > 0;
  const color = up ? theme.success : theme.destructive;
  const moved = delta === null ? null : formatDistance(Math.abs(delta), unit);
  return (
    <View
      accessible
      accessibilityLabel={`Odometer, ${formatDistance(odometer, unit)}${
        moved ? `, ${up ? 'up' : 'down'} ${moved} since the reading before` : ''
      }`}
      style={[styles.tile, cardSurface(theme)]}
    >
      <Text style={[styles.tileLabel, { color: theme.mutedForeground }]}>ODOMETER</Text>
      <View style={styles.tileLine}>
        <Text numberOfLines={1} style={[figure, styles.tileFigure, { color: theme.foreground }]}>
          {odometer.toLocaleString()}
        </Text>
        <Text style={[styles.tileUnit, { color: theme.mutedForeground }]}>
          {unit === 'MI' ? 'mi' : 'km'}
        </Text>
      </View>
      {moved ? (
        <View style={styles.tileLine}>
          <Icon name={up ? 'arrow-up' : 'arrow-down'} size={11} color={color} />
          <Text numberOfLines={1} style={[figure, styles.tileFoot, { color }]}>
            {moved} since last
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * What only the whole record can say about this entry. Since the last one of its kind: the distance,
 * the days, what the fill did per 100 and per km. Then the kind's spend round it as bars — this one
 * in the kind's colour, the typical bill a dashed line — each bar the way to its entry. Either half
 * is left out when the record cannot say it, and the card with both.
 */
function Context({
  event,
  sameKind,
  tint,
  onOpen,
}: {
  event: VehicleEvent;
  sameKind: readonly VehicleEvent[];
  tint: string;
  onOpen: (id: string) => void;
}) {
  const theme = useTheme();
  const since = sincePrevious(event, sameKind);
  const spend = spendWindow(event, sameKind);
  const { quantity } = fillQuantity(event.eventType, event.description);
  const unit = event.odometerUnit === 'MI' ? 'mi' : 'km';

  // Each figure under its icon and name, its unit beside it; `said` is the same for a screen reader.
  const stats: { icon: IconName; label: string; value: string; unit: string; said: string }[] = [];
  if (since?.distance) {
    const driven = formatDistance(since.distance, event.odometerUnit);
    stats.push({
      icon: 'navigate-outline',
      label: 'Driven',
      value: driven.split(' ')[0]!,
      unit,
      said: `${driven} driven`,
    });
  }
  if (since) {
    const days = since.days === 1 ? 'day' : 'days';
    stats.push(
      since.days === 0
        ? {
            icon: 'calendar-outline',
            label: 'Apart',
            value: 'Same',
            unit: 'day',
            said: 'the same day',
          }
        : {
            icon: 'calendar-outline',
            label: 'Apart',
            value: String(since.days),
            unit: days,
            said: `${since.days} ${days} apart`,
          },
    );
  }
  const fill = economy(quantity, since?.distance ?? null, event.odometerUnit);
  if (fill) {
    const [figureText, ...rest] = fill.split(' ');
    stats.push({
      icon: 'leaf-outline',
      label: 'Economy',
      value: figureText!,
      unit: rest.join(' '),
      said: fill,
    });
  }
  if (
    event.cost &&
    since?.distance &&
    (event.eventType === 'FUEL' || event.eventType === 'CHARGE')
  ) {
    const running = formatMoney({
      amountMinor: event.cost.amountMinor / since.distance,
      currency: event.cost.currency,
    });
    stats.push({
      icon: 'cash-outline',
      label: 'Cost',
      value: running,
      unit: `/${unit}`,
      said: `${running} per ${unit}`,
    });
  }

  if (stats.length === 0 && !spend) return null;
  const currency = event.cost?.currency ?? 'USD';

  return (
    <Rise index={4} style={[styles.card, cardSurface(theme)]}>
      {since ? (
        <View style={styles.half}>
          <PressableScale
            onPress={() => onOpen(since.previous.id)}
            accessibilityRole="button"
            accessibilityLabel={`Since the last ${noun(event.eventType)}, ${SHORT_DATE.format(
              new Date(since.previous.occurredAt),
            )}`}
            accessibilityHint="Opens it"
            scaleTo={0.98}
            style={styles.halfHead}
          >
            <Text style={[styles.halfTitle, { color: theme.foreground }]}>
              Since the last {noun(event.eventType)}
            </Text>
            <Text style={[figure, styles.halfAside, { color: theme.mutedForeground }]}>
              {BAR_DATE.format(new Date(since.previous.occurredAt))}
            </Text>
            <Icon name="chevron-forward" size={13} color={theme.mutedForeground} />
          </PressableScale>
          {/* Side by side while they fit; four go two by two. */}
          <View style={styles.stats}>
            {stats.map((stat) => (
              <View
                key={stat.said}
                accessible
                accessibilityLabel={stat.said}
                style={[
                  styles.stat,
                  { backgroundColor: theme.muted },
                  stats.length === 4 ? styles.statHalf : null,
                ]}
              >
                <Label icon={stat.icon}>{stat.label}</Label>
                <View style={styles.statLine}>
                  <Text
                    numberOfLines={1}
                    style={[figure, styles.statValue, { color: theme.foreground }]}
                  >
                    {stat.value}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[styles.statUnit, { color: theme.mutedForeground }]}
                  >
                    {stat.unit}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {spend && event.cost ? (
        <View
          style={[styles.half, since ? [styles.halfBelow, { borderTopColor: theme.border }] : null]}
        >
          <View style={styles.halfHead}>
            <Verdict
              amount={event.cost.amountMinor}
              typical={spend.typical}
              kind={event.eventType}
            />
            <Text style={[figure, styles.halfAside, { color: theme.mutedForeground }]}>
              typical {formatMoney({ amountMinor: spend.typical, currency }, true)}
            </Text>
          </View>
          <Bars
            bars={spend.bars}
            current={event.id}
            max={spend.max}
            typical={spend.typical}
            tint={tint}
            onOpen={onOpen}
          />
          <View style={styles.axis}>
            <Text style={[figure, styles.axisText, { color: theme.mutedForeground }]}>
              {BAR_DATE.format(new Date(spend.bars[0]!.occurredAt))}
            </Text>
            <Text style={[figure, styles.axisText, { color: theme.mutedForeground }]}>
              {BAR_DATE.format(new Date(spend.bars.at(-1)!.occurredAt))}
            </Text>
          </View>
        </View>
      ) : null}
    </Rise>
  );
}

/** This bill against the kind's typical one, in a word and an arrow. */
function Verdict({ amount, typical, kind }: { amount: number; typical: number; kind: EventType }) {
  const theme = useTheme();
  const change = typical > 0 ? Math.round(((amount - typical) / typical) * 100) : 0;
  // Within a few percent is the usual bill, not news.
  const near = Math.abs(change) < 3;
  const color = near ? theme.mutedForeground : change > 0 ? theme.warning : theme.success;
  return (
    <View style={styles.verdict}>
      <Icon
        name={near ? 'remove' : change > 0 ? 'arrow-up' : 'arrow-down'}
        size={13}
        color={color}
      />
      <Text
        numberOfLines={1}
        style={[styles.halfTitle, { flexShrink: 1, color: theme.foreground }]}
      >
        {near
          ? `About your typical ${noun(kind)}`
          : change >= 100
            ? // Past double, a multiple reads at a glance where "250%" has to be worked out.
              `${(amount / typical).toFixed(1).replace(/\.0$/, '')}× typical`
            : `${Math.abs(change)}% ${change > 0 ? 'above' : 'below'} typical`}
      </Text>
    </View>
  );
}

/**
 * The kind's bills as bars, oldest at the left; this one in its colour, the rest a wash of it, the
 * typical bill dashed across. Each bar is the way to its entry.
 */
function Bars({
  bars,
  current,
  max,
  typical,
  tint,
  onOpen,
}: {
  bars: readonly VehicleEvent[];
  current: string;
  max: number;
  typical: number;
  tint: string;
  onOpen: (id: string) => void;
}) {
  const theme = useTheme();
  const level = Math.round(BARS - (typical / max) * BARS);
  return (
    <View style={{ height: BARS }}>
      <View style={styles.bars}>
        {bars.map((bar) => {
          const mine = bar.id === current;
          const height = Math.max(4, Math.round(((bar.cost?.amountMinor ?? 0) / max) * BARS));
          return (
            <PressableScale
              key={bar.id}
              disabled={mine}
              onPress={() => onOpen(bar.id)}
              accessibilityRole="button"
              accessibilityLabel={`${BAR_DATE.format(new Date(bar.occurredAt))}, ${formatMoney(bar.cost)}`}
              accessibilityState={{ selected: mine }}
              scaleTo={0.9}
              style={styles.barSlot}
            >
              <View
                style={[styles.spendBar, { height, backgroundColor: mine ? tint : `${tint}2E` }]}
              />
            </PressableScale>
          );
        })}
      </View>
      <Svg
        pointerEvents="none"
        width="100%"
        height={BARS}
        style={StyleSheet.absoluteFill}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Line
          x1="0"
          x2="100%"
          y1={level}
          y2={level}
          stroke={theme.mutedForeground}
          strokeOpacity={0.55}
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        {/* The bars' ground. */}
        <Line
          x1="0"
          x2="100%"
          y1={BARS - 0.5}
          y2={BARS - 0.5}
          stroke={theme.border}
          strokeWidth={1}
        />
      </Svg>
    </View>
  );
}

/** The note on the kind's wash: a small label, then the words. */
function Note({ event, tint }: { event: VehicleEvent; tint: string }) {
  const theme = useTheme();
  // A fill's quantity is the pump's above; the note is what is left of it.
  const { rest } = fillQuantity(event.eventType, event.description);
  if (!rest) return null;
  return (
    <Rise index={6} style={[styles.note, { backgroundColor: `${tint}12` }]}>
      <View accessible accessibilityLabel={`Note, ${rest}`} style={{ gap: 6 }}>
        <Label icon="reader-outline">Note</Label>
        <Text selectable style={[styles.noteText, { color: theme.foreground }]}>
          {rest}
        </Text>
      </View>
    </Rise>
  );
}

/**
 * What is filed against the entry, under its own heading: photographs as a rail of tall tiles out to
 * the page's edges with the way to add one at its end, then papers. With nothing filed, one dashed
 * line that asks for the receipt.
 */
function Attachments({
  photos,
  documents,
  vehicleId,
  onAdd,
}: {
  photos: VehiclePhoto[];
  documents: VehicleDocument[];
  vehicleId: string;
  onAdd: () => void;
}) {
  const theme = useTheme();
  const count = photos.length + documents.length;
  const add = (
    <PressableScale
      onPress={onAdd}
      accessibilityRole="button"
      accessibilityLabel={count === 0 ? 'Attach a receipt or photo' : 'Add a photo'}
      scaleTo={0.96}
      style={[
        styles.thumb,
        styles.addThumb,
        count === 0 ? styles.addWide : null,
        { borderColor: theme.borderStrong },
      ]}
    >
      <View style={[styles.addDisc, { backgroundColor: theme.muted }]}>
        <Icon name="camera-outline" size={18} color={theme.foreground} />
      </View>
      <Text style={[styles.addText, { color: theme.mutedForeground }]}>
        {count === 0 ? 'Attach a receipt or photo' : 'Add'}
      </Text>
    </PressableScale>
  );
  return (
    <Rise index={7} style={styles.section}>
      <Label icon="images-outline">
        {count > 0 ? `Receipts & photos · ${count}` : 'Receipts & photos'}
      </Label>
      {count === 0 ? (
        add
      ) : photos.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.rail}
          contentContainerStyle={styles.railInner}
        >
          {photos.map((photo) => (
            <View key={photo.id} style={[styles.thumb, { backgroundColor: theme.muted }]}>
              <RemoteImage
                uri={photo.thumbnailUrl}
                cacheKey={photoKey(photo, 'thumb')}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                accessibilityIgnoresInvertColors
              />
            </View>
          ))}
          {add}
        </ScrollView>
      ) : null}
      {documents.length > 0 ? (
        <View style={[styles.card, cardSurface(theme)]}>
          {documents.map((document, place) => (
            <Fragment key={document.id}>
              {place > 0 ? <View style={[styles.rule, { backgroundColor: theme.border }]} /> : null}
              <DocumentLine document={document} vehicleId={vehicleId} />
            </Fragment>
          ))}
        </View>
      ) : null}
    </Rise>
  );
}

function DocumentLine({ document, vehicleId }: { document: VehicleDocument; vehicleId: string }) {
  const theme = useTheme();
  const router = useRouter();
  return (
    <PressableScale
      onPress={() => {
        router.push({
          pathname: '/document/[id]',
          params: { id: document.id, vehicleId, title: document.title },
        });
      }}
      accessibilityRole="button"
      accessibilityLabel={document.title}
      scaleTo={0.99}
      style={styles.documentRow}
    >
      <Icon name="document-text-outline" size={18} color={theme.mutedForeground} />
      <Text numberOfLines={1} style={[typeScale.label, { flex: 1, color: theme.foreground }]}>
        {document.title}
      </Text>
      <Icon name="chevron-forward" size={16} color={theme.mutedForeground} />
    </PressableScale>
  );
}

/**
 * Where the entry belongs and came from, as one quiet line at the page's foot: the vehicle, and when
 * it was logged (by GarajjAI, or imported, when it was not typed in by hand).
 */
function Record({ event, vehicleName }: { event: VehicleEvent; vehicleName: string | undefined }) {
  const theme = useTheme();
  const day = SHORT_DATE.format(new Date(event.createdAt));
  const logged =
    event.source === 'IMPORT'
      ? `Imported ${day}`
      : /^ai$/i.test(event.source)
        ? `Logged ${day} by GarajjAI`
        : `Logged ${day}`;
  return (
    <Rise index={8} style={styles.footer}>
      <Text style={[styles.footerText, { color: theme.mutedForeground }]}>
        {[vehicleName, logged].filter(Boolean).join(' · ')}
      </Text>
    </Rise>
  );
}

/** A small tracked name under its icon's lead, over a figure or a fact. */
function Label({ icon, children }: { icon: IconName; children: string }) {
  const theme = useTheme();
  return (
    <View style={styles.labelRow}>
      <Icon name={icon} size={12} color={theme.mutedForeground} />
      <Text numberOfLines={1} style={[styles.label, { color: theme.mutedForeground }]}>
        {children.toUpperCase()}
      </Text>
    </View>
  );
}

/**
 * Where it happened, as a map with the place on it (user, 2026-12-02: "show map creatively"): the
 * map fills its card edge to edge, and a tag rises over its foot (a trip's From and To with an arrow
 * between, or the place's name) with a key that opens the spot in the phone's maps.
 */
function Whereabouts({ event }: { event: VehicleEvent }) {
  const theme = useTheme();
  const route = event.route ?? null;
  const from = route?.from ?? null;
  const to = route?.to ?? null;
  const path = route?.path ?? [];
  const marks: MapMark[] = [
    ...(from ? [markOf(from, 'start')] : []),
    ...(to ? [markOf(to, 'end')] : []),
    ...(!from && !to && event.location ? [markOf(event.location, 'here')] : []),
  ];
  if (marks.length === 0 && path.length < 2) return null;
  const spot = to ?? from ?? event.location ?? null;
  const go = spot
    ? () =>
        void Linking.openURL(
          `https://www.google.com/maps/search/?api=1&query=${spot.latitude},${spot.longitude}`,
        ).catch(() => undefined)
    : null;
  return (
    <Rise index={4} style={[styles.mapCard, cardSurface(theme)]}>
      <PlaceMap marks={marks} path={path} interactive style={styles.map} />
      <View style={styles.mapTag}>
        {from || to ? (
          <>
            <End label="From" name={from?.name} color={theme.primary} />
            <Icon name="arrow-forward" size={14} color={theme.mutedForeground} />
            <End label="To" name={to?.name} color={theme.foreground} />
          </>
        ) : (
          <>
            <View style={[styles.pinDisc, { backgroundColor: `${theme.primary}1F` }]}>
              <Icon name="location" size={16} color={theme.primary} />
            </View>
            <View style={styles.endText}>
              <Text style={[styles.legLabel, { color: theme.mutedForeground }]}>
                {event.provider ? 'At' : 'Pinned'}
              </Text>
              <Text numberOfLines={1} style={[typeScale.label, { color: theme.foreground }]}>
                {event.provider ??
                  (spot ? `${spot.latitude.toFixed(4)}, ${spot.longitude.toFixed(4)}` : '')}
              </Text>
            </View>
          </>
        )}
        {go ? (
          <PressableScale
            onPress={go}
            accessibilityRole="button"
            accessibilityLabel="Open in maps"
            hitSlop={6}
            scaleTo={0.9}
            style={[styles.mapGo, { backgroundColor: theme.primary }]}
          >
            <Icon name="map" size={16} color={theme.primaryForeground} />
          </PressableScale>
        ) : null}
      </View>
    </Rise>
  );
}

/** One end of a trip on the map's tag: its mark in the map's colour, the label, the place. */
function End({ label, name, color }: { label: string; name: string | undefined; color: string }) {
  const theme = useTheme();
  return (
    <View style={styles.endText} accessible accessibilityLabel={`${label}: ${name ?? 'not set'}`}>
      <View style={styles.endHead}>
        <View style={[styles.endMark, { backgroundColor: color }]} />
        <Text style={[styles.legLabel, { color: theme.mutedForeground }]}>{label}</Text>
      </View>
      <Text numberOfLines={1} style={[typeScale.label, { color: theme.foreground }]}>
        {name ?? '-'}
      </Text>
    </View>
  );
}

/** The page before the entry arrives: the hero's shapes and the sheet's, waiting. */
function Placeholder() {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading the entry"
      style={styles.content}
    >
      <View style={styles.hero}>
        <Skeleton width={DISC} height={DISC} radius={DISC / 2} />
        <View style={[styles.heroText, { gap: 10 }]}>
          <Skeleton width={150} height={18} />
          <Skeleton width={130} height={34} />
        </View>
        <Skeleton width={190} height={16} />
      </View>
      <Skeleton width="100%" height={128} style={leaf('md')} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs },
  content: { gap: spacing.md },
  disc: { width: DISC, height: DISC, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', top: (DISC - HALO) / 2, left: (DISC - HALO) / 2 },
  hero: { alignItems: 'center', gap: 10, paddingTop: spacing.xl, paddingBottom: spacing.xs },
  heroText: { alignItems: 'center', gap: 2 },
  title: {
    fontSize: 19,
    lineHeight: 25,
    fontWeight: '600',
    letterSpacing: -0.3,
    textAlign: 'center',
    paddingHorizontal: spacing.xl,
  },
  amount: { flexDirection: 'row', alignItems: 'baseline' },
  whole: { fontSize: 36, lineHeight: 44, fontWeight: '600', letterSpacing: -1.2 },
  cents: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.4 },
  heroMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.lg,
  },
  heroPlace: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 3, marginLeft: 6 },
  heroPlaceText: { flexShrink: 1 },
  heroDate: { fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: -0.2 },
  card: leaf('md'),
  section: { gap: 10 },
  readout: { gap: spacing.sm },
  // Filled and odometer: two tiles in a row, one alone takes the whole row.
  tiles: { flexDirection: 'row', gap: spacing.sm },
  tile: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
  },
  tileLabel: { fontSize: 10, lineHeight: 13, fontWeight: '700', letterSpacing: 0.6 },
  tileLine: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  tileFigure: {
    flexShrink: 1,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: -0.6,
  },
  tileUnit: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  tileFoot: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
  },
  pillLabel: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  pillValue: { flexShrink: 1, fontSize: 13, lineHeight: 17, fontWeight: '700' },
  // The map edge to edge, the place's tag rising over its foot.
  // The map inset in its card, the place's tag on the card under it (the map keeps its credit).
  mapCard: { ...leaf('md'), padding: 6, gap: 6 },
  map: { height: 200 },
  mapTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 6,
    paddingRight: 2,
    paddingBottom: 2,
  },
  pinDisc: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endText: { flex: 1, minWidth: 0, gap: 1 },
  endHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  endMark: { width: 8, height: 8, borderRadius: 4 },
  mapGo: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legLabel: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { flexShrink: 1, fontSize: 9.5, lineHeight: 12, fontWeight: '700', letterSpacing: 0.7 },
  half: { paddingHorizontal: 14, paddingVertical: 12, gap: 10 },
  halfBelow: { borderTopWidth: StyleSheet.hairlineWidth },
  halfHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  halfTitle: { flex: 1, fontSize: 13, lineHeight: 17, fontWeight: '600' },
  halfAside: { fontSize: 11, lineHeight: 14, fontWeight: '500' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // Equal tiles on the muted wash, as the dash's readings sit.
  stat: { flexGrow: 1, flexBasis: 0, minWidth: 0, gap: 4, padding: 10, borderRadius: radius.lg },
  statHalf: { flexBasis: '40%' },
  statLine: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  statValue: {
    flexShrink: 1,
    fontSize: 18,
    lineHeight: 23,
    fontWeight: '600',
    letterSpacing: -0.4,
  },
  statUnit: { flexShrink: 1, fontSize: 9, lineHeight: 11, fontWeight: '500', opacity: 0.75 },
  verdict: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  bars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  barSlot: { flex: 1, height: BARS, alignItems: 'center', justifyContent: 'flex-end' },
  // Slim, whatever the count: wide blocks of near-equal bills read as a wall, not a trend.
  spendBar: {
    width: '60%',
    maxWidth: 20,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    borderBottomLeftRadius: 1.5,
    borderBottomRightRadius: 1.5,
  },
  axis: { flexDirection: 'row', justifyContent: 'space-between' },
  axisText: { fontSize: 10, lineHeight: 13, fontWeight: '500' },
  // The note on the kind's wash, under a small label.
  note: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
  },
  noteText: { fontSize: 15, lineHeight: 22, fontWeight: '500' },
  // Out to the page's edges, so the tiles scroll under them.
  rail: { marginHorizontal: -spacing.lg },
  railInner: { gap: spacing.sm, paddingHorizontal: spacing.lg },
  thumb: { width: 112, height: 140, borderRadius: radius.lg, overflow: 'hidden' },
  addThumb: {
    borderWidth: 1,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  // With nothing filed, the add tile is the whole line.
  addWide: {
    width: 'auto',
    height: 64,
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 12,
    paddingHorizontal: 14,
  },
  addDisc: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addText: { fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: 42 },
  documentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  footer: { alignItems: 'center', paddingTop: spacing.xs },
  footerText: { fontSize: 11.5, lineHeight: 15, fontWeight: '500', textAlign: 'center' },
});
