import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import type {
  MaintenancePlan,
  PartLine,
  VehicleDocument,
  PartProduct,
  UpdatePart,
  Vehicle,
  VehiclePart,
} from '@vehicle-os/contracts';
import {
  convertDistance,
  currentParts,
  draftAsPart,
  draftFor as domainDraftFor,
  draftFromPart,
  lastFitted,
  PART_GROUPS,
  partAmount as domainAmount,
  partName,
  partPosition,
  partPositionsFor,
  partProductKey,
  partSummary as domainSummary,
  partUnitWord,
  positionsForJob,
  productsFor,
  toPartLine,
  type PartDraft,
  type PartPosition,
  type PartUnit,
  type RecordedPart,
  type VehicleType,
} from '@vehicle-os/domain';
import { activityQuery, documentsQuery, partsQuery, queryKeys } from '@vehicle-os/api-client/react';
import {
  amountOnly,
  digitsOnly,
  dueGauge,
  localDay,
  spanOfDays,
  stampForDay,
} from '@vehicle-os/ui';
import { newId } from '@vehicle-os/utils';
import { Fact, Rail } from '@/components/add-kit';
import { RemoteImage } from '@/components/remote-image';
import { useSurface } from '@/components/timeline';
import { api } from '@/lib/api';
import { DateField } from '@/lib/date-picker';
import { dialog, FAILED } from '@/lib/dialog';
import { DATE_LOCALE, formatDistance, humanise } from '@/lib/format';
import { Eyebrow, Icon, type IconName } from '@/lib/instrument';
import { PART_ART } from '@/lib/kind-art';
import { MenuSheet } from '@/lib/pickers';
import { usePendingWrites, type PendingWrite, type SentWrite } from '@/lib/offline';
import { PressableScale, Rise } from '@/lib/motion';
import { CARD, cardSurface, figure, leaf, radius, spacing, typeScale, useTheme } from '@/lib/theme';
import { Button, Pairs, Skeleton } from '@/lib/ui';

/*
 * Parts and fluids on the phone (PRD §17): what went into a vehicle, read off its lines. The add
 * form's "What went in", the vehicle's Parts view, an entry's own lines and a reminder's "Last:"
 * are all this file, so a product reads the same wherever it shows.
 */

const DATE = new Intl.DateTimeFormat(DATE_LOCALE, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

export const positionLabel = (position: string) =>
  partPosition(position)?.label ?? humanise(position);

/** Each position's own drawing, Solar's two-tone; anything else is the toolbox. */
const PART_ICON: Record<string, IconName> = {
  ENGINE_OIL: 'part-oil',
  OIL_FILTER: 'part-filter',
  AIR_FILTER: 'part-air',
  FUEL_FILTER: 'part-fuel',
  SPARK_PLUGS: 'part-spark',
  TIMING_BELT: 'part-belt',
  COOLANT: 'part-coolant',
  GEARBOX_OIL: 'part-gearbox',
  CHAIN: 'part-chain',
  SPROCKETS: 'part-sprocket',
  BRAKE_PADS_FRONT: 'part-pads',
  BRAKE_PADS_REAR: 'part-pads',
  BRAKE_DISCS_FRONT: 'part-disc',
  BRAKE_DISCS_REAR: 'part-disc',
  BRAKE_FLUID: 'part-fluid',
  TYRES_FRONT: 'part-tyre',
  TYRES_REAR: 'part-tyre',
  BATTERY: 'part-battery',
  WIPER_BLADES: 'part-wiper',
  CABIN_FILTER: 'part-air',
  ANODES: 'part-anode',
  IMPELLER: 'part-impeller',
  OTHER: 'part-other',
};

/** The colour a position's group wears: fluids and the engine orange, brakes red, and so on. */
function groupTint(theme: ReturnType<typeof useTheme>, position: string): string | null {
  switch (partPosition(position)?.group) {
    case 'ENGINE':
      return theme.chartRefuel;
    case 'DRIVETRAIN':
    case 'SUSPENSION':
    case 'HULL':
      return theme.chartService;
    case 'BRAKES':
      return theme.destructive;
    case 'TYRES':
      return theme.chartTrip;
    case 'ELECTRICAL':
      return theme.warning;
    case 'BODY':
      return theme.chartExpense;
    default:
      return null;
  }
}

/**
 * A position's icon: its drawing in its group's colour, on a tile washed in it — or, `bare`, the
 * drawing alone, for a chip.
 */
export function PartIcon({
  position,
  size = 36,
  bare = false,
}: {
  position: string;
  size?: number;
  bare?: boolean;
}) {
  const theme = useTheme();
  const tint = groupTint(theme, position);
  const image = PART_ART[position];
  // A drawing fills its square with no tile behind it (user, 2026-12-02); a Solar glyph keeps its wash.
  const drawn = bare || image ? size : Math.round(size * 0.56);
  const drawing = image ? (
    <Image source={image} style={{ width: drawn, height: drawn }} resizeMode="contain" />
  ) : (
    <Icon
      name={PART_ICON[position] ?? 'part-other'}
      size={drawn}
      color={tint ?? theme.mutedForeground}
    />
  );
  if (bare || image) return drawing;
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
        backgroundColor: tint ? `${tint}1F` : theme.muted,
      }}
    >
      {drawing}
    </View>
  );
}

/** "4.2 L", "×4" — the domain's, in this phone's own number format. */
export const partAmount = (quantity: number | null, unit: PartUnit | null) =>
  domainAmount(quantity, unit, DATE_LOCALE);
/** "Castrol Edge 5W-30 · 4.2 L"; a line that named nothing says so. */
export const partSummary = (part: RecordedPart) => domainSummary(part, DATE_LOCALE);

/** A line as the screens read it: the server's, or one still on this phone waiting to be sent. */
export type PartLike = VehiclePart & { readonly local?: true };
export type { PartDraft };

/**
 * The lines of entries still queued on this phone, as the lines they will become — so a service
 * logged at the roadside shows its oil at once, and the next one offers it as "same as last
 * time". One the server has taken stays until this vehicle's parts are read again after it.
 */
function queuedLines(
  writes: readonly (PendingWrite | SentWrite)[],
  vehicleId: string,
  readAt: number,
): PartLike[] {
  return writes.flatMap((write) => {
    if ('sentAt' in write && write.sentAt <= readAt) return [];
    if (
      (write.kind !== 'event' &&
        write.kind !== 'maintenance' &&
        write.kind !== 'maintenance-log') ||
      write.vehicleId !== vehicleId
    ) {
      return [];
    }
    const at = write.kind === 'event' ? write.body.occurredAt : write.body.performedAt;
    return (write.body.parts ?? []).map((line, index): PartLike => ({
      id: line.id ?? `${write.id}:${index}`,
      vehicleId,
      eventId: null,
      position: line.position,
      action: line.action ?? 'REPLACED',
      brand: line.brand ?? null,
      name: line.name ?? null,
      spec: line.spec ?? null,
      partNumber: line.partNumber ?? null,
      quantity: line.quantity ?? null,
      unit: line.quantity == null ? null : (line.unit ?? null),
      cost: null,
      fittedAt: at,
      odometer: write.body.odometer ?? null,
      odometerUnit: write.body.odometerUnit ?? null,
      warrantyUntil: line.warrantyUntil ?? null,
      notes: null,
      createdAt: new Date(write.queuedAt).toISOString(),
      local: true,
    }));
  });
}

/** The server's lines with this phone's queued ones in their places, newest first as the API orders. */
function withQueued(server: readonly VehiclePart[], queued: PartLike[]): readonly PartLike[] {
  const known = new Set(server.map((part) => part.id));
  const fresh = queued.filter((part) => !known.has(part.id));
  if (fresh.length === 0) return server;
  const at = (part: PartLike) => Date.parse(part.fittedAt ?? part.createdAt);
  // `sort` on the copy: Hermes has no `toSorted`.
  return [...fresh, ...server].sort(
    (a, b) => at(b) - at(a) || Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/** One cached read for every parts screen: the lines, what is fitted now, the garage's products. */
export function useParts(vehicle: Vehicle) {
  const query = useQuery(partsQuery(api, vehicle.id));
  const writes = usePendingWrites();
  const server = query.data?.data;
  const readAt = query.dataUpdatedAt;
  const history = useMemo(
    () => withQueued(server ?? [], queuedLines(writes, vehicle.id, readAt)),
    [server, writes, vehicle.id, readAt],
  );
  const current = useMemo(() => currentParts(history), [history]);
  const positions = useMemo(
    () => partPositionsFor(vehicle.vehicleType as VehicleType, vehicle.specs),
    [vehicle.vehicleType, vehicle.specs],
  );
  return {
    query,
    history,
    current,
    products: query.data?.products ?? [],
    positions,
  };
}

export { lastFitted };

// --- A line being written ----------------------------------------------------

/** The domain's line drafts, shared with the web's add form, given an id here. */
export const draftFor = (position: PartPosition, vehicle: Vehicle, last?: RecordedPart) =>
  domainDraftFor(newId(), position, vehicle, last);
export const toLine = (draft: PartDraft): PartLine => toPartLine(draft);

/**
 * One line's fields: the products this garage used here before as one-tap chips, then the product
 * as its own label, how much went in — and for a fluid whether it was changed or topped up — then
 * `when` (the dialog's fitted day and reading), and for a part how long its cover runs, as chips.
 */
function PartEditor({
  draft,
  products,
  onChange,
  from,
  when,
}: {
  draft: PartDraft;
  products: readonly PartProduct[];
  onChange: (draft: PartDraft) => void;
  /** The day it went in, that a warranty's years count from; today when not known. */
  from?: string;
  /** Between how much and the warranty: when it went in. */
  when?: ReactNode;
}) {
  const spec = partPosition(draft.position)!;
  const offered = productsFor(products, draft.position).slice(0, 8);
  const chosen = partProductKey(draft);
  // Any change by hand is no longer "same as last time", nor the photo's word.
  const set = (patch: Partial<PartDraft>) =>
    onChange({ ...draft, ...patch, same: false, read: false });
  const topped = draft.action === 'TOPPED_UP';
  const start = from || localDay();

  return (
    <View style={styles.editorBody}>
      {offered.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.chips}
        >
          {offered.map((product) => (
            <Fact
              key={partProductKey(product)}
              icon={partProductKey(product) === chosen ? undefined : 'refresh'}
              label={partName(product)!}
              selected={partProductKey(product) === chosen}
              onPress={() =>
                set({
                  brand: product.brand ?? '',
                  name: product.name ?? '',
                  spec: product.spec ?? '',
                  partNumber: product.partNumber ?? '',
                  ...(product.quantity !== null
                    ? { quantity: String(product.quantity), unit: product.unit ?? draft.unit }
                    : {}),
                })
              }
            />
          ))}
        </ScrollView>
      ) : null}
      <ProductLabel draft={draft} liquid={spec.liquid === true} hint={spec.specHint} set={set} />
      <Group
        label={spec.liquid ? 'How much' : 'How many'}
        aside={
          spec.liquid ? (
            // A fluid goes in two ways.
            <View style={styles.wrap}>
              <Fact
                label="Changed"
                selected={!topped}
                onPress={() => set({ action: 'REPLACED' })}
              />
              <Fact
                label="Topped up"
                selected={topped}
                onPress={() => set({ action: 'TOPPED_UP' })}
              />
            </View>
          ) : null
        }
      >
        <Amount
          value={draft.quantity}
          unit={draft.unit && draft.unit !== 'PIECE' ? partUnitWord(draft.unit) : undefined}
          step={spec.liquid ? 0.5 : 1}
          said={`${spec.label} quantity`}
          onChange={(quantity) => set({ quantity })}
        />
      </Group>
      {when}
      {spec.liquid ? null : (
        // A part carries cover — a battery's years, a tyre's road hazard — a fluid does not.
        <Group label="Warranty">
          <DayChips
            value={draft.warrantyUntil}
            onChange={(warrantyUntil) => set({ warrantyUntil })}
            days={[1, 2, 3].map((years) => ({
              label: `${years} yr`,
              day: yearsOn(start, years),
            }))}
            min={start}
            label="Warranty until"
          />
        </Group>
      )}
    </View>
  );
}

/** A day as `localDay` writes it, some whole years on; the 29th of February lands on the 28th. */
function yearsOn(day: string, years: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  return localDay(
    { months: years * 12 },
    new Date(year, month - 1, month === 2 && date === 29 ? 28 : date),
  );
}

const SHORT_DAY = new Intl.DateTimeFormat(DATE_LOCALE, { month: 'short', day: 'numeric' });

/** A day as a chip says it: "Nov 30", with its year only when that is not this one. */
const shortDay = (day: string) => {
  const date = new Date(`${day}T12:00:00`);
  return date.getFullYear() === new Date().getFullYear()
    ? SHORT_DAY.format(date)
    : DATE.format(date);
};

/** A small sentence-case heading over a group, with room at its right for a control. */
function Group({
  label,
  aside,
  children,
}: {
  label: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <Text numberOfLines={1} style={[styles.groupLabel, { color: theme.mutedForeground }]}>
          {label}
        </Text>
        {aside}
      </View>
      {children}
    </View>
  );
}

/**
 * The product as the label on its box: the brand small over the name, and under a tear line the
 * grade (or size) and the part number as pills. One card; a copper edge while any of it is typed in.
 */
function ProductLabel({
  draft,
  liquid,
  hint,
  set,
}: {
  draft: PartDraft;
  liquid: boolean;
  hint?: string;
  set: (patch: Partial<PartDraft>) => void;
}) {
  const theme = useTheme();
  const name = useRef<TextInputInstance>(null);
  const [focused, setFocused] = useState(false);
  const focus = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };
  const words = {
    placeholderTextColor: theme.placeholder,
    autoCorrect: false,
    autoCapitalize: 'words' as const,
    returnKeyType: 'done' as const,
    ...focus,
  };
  return (
    <Pressable
      onPress={() => name.current?.focus()}
      accessible={false}
      style={[
        styles.label,
        { backgroundColor: theme.muted, borderColor: focused ? theme.primary : 'transparent' },
      ]}
    >
      <TextInput
        value={draft.brand}
        onChangeText={(brand) => set({ brand })}
        placeholder="Brand"
        accessibilityLabel="Brand"
        maxLength={80}
        {...words}
        style={[styles.labelInput, styles.labelBrand, { color: theme.primary }]}
      />
      <TextInput
        ref={name}
        value={draft.name}
        onChangeText={(value) => set({ name: value })}
        placeholder="Product"
        accessibilityLabel="Product"
        maxLength={120}
        {...words}
        style={[styles.labelInput, styles.labelName, { color: theme.foreground }]}
      />
      <View style={styles.tear}>
        <View style={[styles.tearLine, { borderColor: theme.borderStrong }]} />
      </View>
      <View style={styles.wrap}>
        <PillInput
          icon={liquid ? 'beaker-outline' : 'resize-outline'}
          value={draft.spec}
          onChange={(value) => set({ spec: value })}
          placeholder={hint ? `e.g. ${hint}` : liquid ? 'Grade' : 'Size'}
          said={liquid ? 'Grade' : 'Size or type'}
          fill={theme.cardRaised}
          {...focus}
        />
        <PillInput
          icon="barcode-outline"
          value={draft.partNumber}
          onChange={(partNumber) => set({ partNumber })}
          placeholder="Part no."
          said="Part number"
          autoCapitalize="characters"
          fill={theme.cardRaised}
          {...focus}
        />
      </View>
    </Pressable>
  );
}

/** A short field as a pill: its icon, what is typed, its unit. */
function PillInput({
  icon,
  value,
  onChange,
  placeholder,
  said,
  unit,
  fill,
  keyboardType,
  autoCapitalize = 'words',
  onFocus,
  onBlur,
}: {
  icon: IconName;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  said: string;
  unit?: string;
  fill: string;
  keyboardType?: TextInputProps['keyboardType'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const theme = useTheme();
  const field = useRef<TextInputInstance>(null);
  return (
    <Pressable
      onPress={() => field.current?.focus()}
      accessible={false}
      style={[styles.pill, { backgroundColor: fill }]}
    >
      <Icon name={icon} size={14} color={theme.mutedForeground} />
      <TextInput
        ref={field}
        value={value}
        onChangeText={onChange}
        onFocus={onFocus}
        onBlur={onBlur}
        placeholder={placeholder}
        placeholderTextColor={theme.placeholder}
        accessibilityLabel={said}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        maxLength={80}
        returnKeyType="done"
        style={[styles.pillInput, keyboardType ? figure : null, { color: theme.foreground }]}
      />
      {unit ? (
        <Text style={[styles.pillUnit, { color: theme.mutedForeground }]}>{unit}</Text>
      ) : null}
    </Pressable>
  );
}

/**
 * How much, as a figure between − and +: a whole piece a press, or half a litre or quart; anything
 * finer is typed.
 */
function Amount({
  value,
  unit,
  step,
  said,
  onChange,
}: {
  value: string;
  unit?: string;
  step: number;
  said: string;
  onChange: (value: string) => void;
}) {
  const theme = useTheme();
  const amount = Number(value) || 0;
  const nudge = (by: number) => onChange(String(Math.max(0, Math.round((amount + by) * 10) / 10)));
  const key = (icon: IconName, label: string, by: number) => (
    <PressableScale
      onPress={() => {
        nudge(by);
      }}
      disabled={by < 0 && amount <= 0}
      accessibilityRole="button"
      accessibilityLabel={label}
      scaleTo={0.88}
      style={[styles.stepKey, { backgroundColor: theme.cardRaised }]}
    >
      <Icon name={icon} size={18} color={theme.foreground} />
    </PressableScale>
  );
  return (
    <View style={[styles.amount, { backgroundColor: theme.muted }]}>
      {key('remove', `Less, ${said}`, -step)}
      <View style={styles.amountMiddle}>
        <TextInput
          value={value}
          onChangeText={(text) => onChange(amountOnly(text))}
          placeholder={step < 1 ? '0' : '1'}
          placeholderTextColor={theme.placeholder}
          keyboardType="decimal-pad"
          accessibilityLabel={said}
          returnKeyType="done"
          style={[figure, styles.amountFigure, { color: theme.foreground }]}
        />
        {unit ? (
          <Text style={[styles.amountUnit, { color: theme.mutedForeground }]}>{unit}</Text>
        ) : null}
      </View>
      {key('add', `More, ${said}`, step)}
    </View>
  );
}

/**
 * A day chosen with chips: the days people mean most and a calendar chip for any other — which,
 * once a day is picked there, wears it. A press on the chosen one lets it go: no day.
 */
function DayChips({
  value,
  onChange,
  days,
  min,
  max,
  label,
}: {
  value: string;
  onChange: (day: string) => void;
  days: readonly { label: string; day: string }[];
  min?: string;
  max?: string;
  /** What the calendar is for, as a screen reader says it. */
  label: string;
}) {
  const other = value !== '' && !days.some((option) => option.day === value);
  return (
    <View style={styles.wrap}>
      {days.map((option) => (
        <Fact
          key={option.label}
          label={option.label}
          selected={option.day === value}
          onPress={() => onChange(option.day === value ? '' : option.day)}
        />
      ))}
      <DateField
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        label={label}
        trigger={(_said, open) => (
          <Fact
            icon={other ? undefined : 'calendar-outline'}
            label={other ? shortDay(value) : 'Pick'}
            selected={other}
            onPress={open}
            onRemove={other ? () => onChange('') : undefined}
          />
        )}
      />
    </View>
  );
}

/** A line as one row: its position's glyph and name, what went in, and how to change or drop it. */
function LineRow({
  draft,
  open,
  onToggle,
  onRemove,
}: {
  draft: PartDraft;
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const theme = useTheme();
  const label = positionLabel(draft.position);
  const summary = partSummary(draftAsPart(draft));
  return (
    <PressableScale
      onPress={() => {
        onToggle();
      }}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${label}: ${summary}${draft.same ? ', same as last time' : draft.read ? ', read from the photo' : ''}`}
      accessibilityHint={open ? 'Closes it' : 'Opens it to change'}
      scaleTo={0.99}
      style={styles.line}
    >
      <PartIcon position={draft.position} size={32} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <View style={styles.lineHead}>
          <Text numberOfLines={1} style={[styles.lineLabel, { color: theme.foreground }]}>
            {label}
          </Text>
          {draft.same ? (
            <View style={[styles.same, { backgroundColor: theme.successSoft }]}>
              <Icon name="refresh" size={10} color={theme.success} />
              <Text style={[styles.sameText, { color: theme.success }]}>Same as last time</Text>
            </View>
          ) : draft.read ? (
            <View style={[styles.same, { backgroundColor: theme.primarySoft }]}>
              <Icon name="sparkles" size={10} color={theme.primary} />
              <Text style={[styles.sameText, { color: theme.primary }]}>From the photo</Text>
            </View>
          ) : draft.action === 'TOPPED_UP' ? (
            <View style={[styles.same, { backgroundColor: theme.muted }]}>
              <Text style={[styles.sameText, { color: theme.mutedForeground }]}>Top-up</Text>
            </View>
          ) : null}
        </View>
        <Text numberOfLines={1} style={[typeScale.caption, { color: theme.mutedForeground }]}>
          {summary}
        </Text>
      </View>
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.mutedForeground} />
      <PressableScale
        onPress={() => {
          onRemove();
        }}
        accessibilityRole="button"
        accessibilityLabel={`Leave out ${label}`}
        hitSlop={8}
        scaleTo={0.85}
        style={styles.remove}
      >
        <Icon name="close" size={15} color={theme.mutedForeground} />
      </PressableScale>
    </PressableScale>
  );
}

/**
 * The add form's "What went in": the lines on a card, one open at a time to change, and a rail of
 * the vehicle's positions to add another. Completing a reminder arrives with its lines already
 * here, each the product fitted last time — so a routine oil service is saved as it was before.
 */
export function PartLinesField({
  vehicle,
  lines,
  onChange,
}: {
  vehicle: Vehicle;
  lines: readonly PartDraft[];
  onChange: (lines: PartDraft[]) => void;
}) {
  const theme = useTheme();
  const { current, products, positions } = useParts(vehicle);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const taken = new Set(lines.map((line) => line.position));
  const left = positions.filter((position) => position === 'OTHER' || !taken.has(position));

  const add = (position: PartPosition) => {
    const draft = draftFor(position, vehicle, current.get(position));
    onChange([...lines, draft]);
    setAdding(false);
    // A line with nothing in it yet opens to be filled; one filled from last time stays shut.
    setOpen(draft.same ? null : draft.id);
  };

  return (
    <View style={{ gap: spacing.sm }}>
      <Eyebrow>What went in</Eyebrow>
      {lines.length > 0 ? (
        <View style={[styles.card, cardSurface(theme)]}>
          {lines.map((draft, place) => (
            <Fragment key={draft.id}>
              {place > 0 ? <View style={[styles.rule, { backgroundColor: theme.border }]} /> : null}
              <LineRow
                draft={draft}
                open={open === draft.id}
                onToggle={() => setOpen(open === draft.id ? null : draft.id)}
                onRemove={() => onChange(lines.filter((line) => line.id !== draft.id))}
              />
              {open === draft.id ? (
                <View style={styles.editor}>
                  <PartEditor
                    draft={draft}
                    products={products}
                    onChange={(next) =>
                      onChange(lines.map((line) => (line.id === next.id ? next : line)))
                    }
                  />
                </View>
              ) : null}
            </Fragment>
          ))}
        </View>
      ) : null}
      {adding ? (
        <Rail
          inset={spacing.lg}
          items={left.map((position) => ({
            key: position,
            label: positionLabel(position),
            glyph: <PartIcon position={position} size={17} bare />,
            selected: false,
            onPress: () => add(position),
          }))}
        />
      ) : (
        <View style={styles.wrap}>
          <Fact
            icon="add"
            label={lines.length ? 'Another part or fluid' : 'Add a part or fluid'}
            onPress={() => setAdding(true)}
          />
        </View>
      )}
    </View>
  );
}

// --- The vehicle's parts -----------------------------------------------------

/** How far the vehicle has gone on a line, and how long it has been in: the wear that matters. */
function wear(
  part: VehiclePart,
  vehicle: Vehicle,
): { driven: string | null; age: string | null; since: string | null } {
  if (!part.fittedAt) return { driven: null, age: null, since: null };
  let driven: string | null = null;
  if (part.odometer !== null && part.odometerUnit && vehicle.currentOdometer !== null) {
    const at = convertDistance(part.odometer, part.odometerUnit, vehicle.odometerUnit);
    const gone = Math.round(vehicle.currentOdometer - at);
    if (gone > 0) driven = formatDistance(gone, vehicle.odometerUnit);
  }
  const days = Math.floor((Date.now() - Date.parse(part.fittedAt)) / 86_400_000);
  return {
    driven,
    age: days >= 1 ? spanOfDays(days) : 'Today',
    since: DATE.format(new Date(part.fittedAt)),
  };
}

/** A reading's figure and its unit: "3,460 mi" → ["3,460", "mi"]; "Today" → ["Today", ""]. */
const splitUnit = (text: string): [string, string] => {
  const at = text.lastIndexOf(' ');
  return at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [text, ''];
};

/** "Warranty until 3 Mar 2028", or that it has ended; nothing without one. */
function warrantyText(
  until: string | null,
): { text: string; ended: boolean; soon: boolean } | null {
  if (!until) return null;
  const end = new Date(`${until}T00:00:00`);
  const days = Math.round((end.getTime() - Date.now()) / 86_400_000);
  return days < 0
    ? { text: `Warranty ended ${DATE.format(end)}`, ended: true, soon: false }
    : { text: `Warranty until ${DATE.format(end)}`, ended: false, soon: days <= 60 };
}

/** The add screen, for a position (a new line there) or a line (to correct it). */
export const partRoute = (vehicleId: string, to: { position?: string; partId?: string } = {}) => ({
  pathname: '/add/part' as const,
  params: { vehicleId, ...to },
});

/**
 * What a line can have done to it: corrected on the add screen, or removed — a mistake typed in,
 * never the entry it came with. A line still on this phone has nothing on the server to change.
 */
function useLineActions(vehicleId: string) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const removal = useMutation({
    mutationFn: (partId: string) => api.parts.remove(vehicleId, partId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.parts(vehicleId) });
    },
    onError: (error) => dialog('Could not remove it', (error as Error).message, undefined, FAILED),
  });
  const waiting = (part: PartLike) => {
    if (!part.local) return false;
    dialog('Waiting to sync', 'It can be changed once it has been sent.', undefined, {
      icon: 'cloud-upload-outline',
    });
    return true;
  };
  const edit = (part: PartLike) => {
    if (!waiting(part)) router.push(partRoute(vehicleId, { partId: part.id }));
  };
  // Its receipt, its warranty card, a photo of the box: the add-document screen, filed against it.
  const attach = (part: PartLike) => {
    if (waiting(part)) return;
    router.push({
      pathname: '/add/document',
      params: {
        vehicleId,
        partId: part.id,
        documentType: part.warrantyUntil ? 'WARRANTY' : 'RECEIPT',
        title: `${positionLabel(part.position)} · ${partName(part) ?? 'receipt'}`,
      },
    });
  };
  const open = (paper: VehicleDocument) =>
    router.push({
      pathname: '/document/[id]',
      params: { id: paper.id, vehicleId, title: paper.title },
    });
  const remove = (part: PartLike) => {
    if (waiting(part)) return;
    dialog(
      `Remove ${positionLabel(part.position).toLowerCase()}?`,
      `${partSummary(part)} leaves the history. The entry it came with stays.`,
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => removal.mutate(part.id) },
      ],
    );
  };
  // Held: the same two, asked.
  const hold = (part: PartLike) => {
    if (waiting(part)) return;
    dialog(positionLabel(part.position), partSummary(part), [
      { text: 'Edit', onPress: () => edit(part) },
      { text: 'Remove', style: 'destructive', onPress: () => remove(part) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  return { edit, remove, hold, attach, open };
}

/** How far through its service a position is: the most worn reminder whose job covers it. */
type Life = { progress: number; status: MaintenancePlan['status'] };

function useLives(vehicleId: string): ReadonlyMap<string, Life> {
  // The Due tab's own read, so the cache, not another request.
  const activity = useQuery(activityQuery(api, vehicleId));
  return useMemo(() => {
    const lives = new Map<string, Life>();
    for (const item of activity.data?.planned ?? []) {
      if (item.kind !== 'SCHEDULE') continue;
      const gauge = dueGauge(item.schedule);
      if (!gauge) continue;
      for (const position of positionsForJob(item.schedule.title)) {
        if (gauge.progress > (lives.get(position)?.progress ?? -1)) {
          lives.set(position, { progress: gauge.progress, status: item.schedule.status });
        }
      }
    }
    return lives;
  }, [activity.data]);
}

/**
 * A position with something fitted, as a tile: its drawing, its name over what is there, a bar of
 * its service used when a reminder covers it, and how far and how long it has been in. Its cover,
 * its papers and a line still on this phone are marks in the corner, not words.
 */
function PartTile({
  part,
  vehicle,
  life,
  papers,
  onPress,
}: {
  part: PartLike;
  vehicle: Vehicle;
  life: Life | undefined;
  papers: number;
  onPress: () => void;
}) {
  const theme = useTheme();
  const surface = useSurface();
  const label = positionLabel(part.position);
  const warranty = warrantyText(part.warrantyUntil);
  const covered = warranty && !warranty.ended;
  const { driven, age, since } = wear(part, vehicle);
  // "3,460 mi" → the figure and its unit, drawn apart.
  const lead = splitUnit(driven ?? age ?? '—');
  const tone =
    life?.status === 'OVERDUE'
      ? theme.destructive
      : life?.status === 'DUE_SOON'
        ? theme.warning
        : theme.primary;
  return (
    <PressableScale
      onPress={() => {
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={[
        `${label}: ${partSummary(part)}`,
        since ? `fitted ${since}` : 'date not recorded',
        driven ? `${driven} since` : null,
        life ? `${Math.round(life.progress * 100)}% of its service used` : null,
        covered ? warranty.text : null,
        papers > 0 ? `${papers} ${papers === 1 ? 'attachment' : 'attachments'}` : null,
        part.local ? 'waiting to sync' : null,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityHint="Shows its history and what can be done."
      scaleTo={0.97}
      style={[styles.partTile, { backgroundColor: surface }]}
    >
      <View style={styles.partTop}>
        <PartIcon position={part.position} size={36} />
        {/* The wear as a tag in ink, black by day and white at night: the figure big, its unit small. */}
        <View style={[styles.partWear, { backgroundColor: theme.foreground }]}>
          <View style={styles.wearLine}>
            <Text
              numberOfLines={1}
              style={[figure, styles.wearFigure, { color: theme.background }]}
            >
              {lead[0]}
            </Text>
            {lead[1] ? (
              // Quieter by opacity, not by colour: high-contrast text would redraw a faint colour solid.
              <Text style={[styles.wearUnit, { color: theme.background }]}>{lead[1]}</Text>
            ) : null}
          </View>
          {driven && age ? (
            <Text numberOfLines={1} style={[styles.wearAge, { color: theme.background }]}>
              {age}
            </Text>
          ) : null}
        </View>
      </View>
      <View>
        <View style={styles.partHead}>
          <Text numberOfLines={1} style={[styles.partName, { color: theme.foreground }]}>
            {label}
          </Text>
          {part.local ? <Icon name="cloud-upload-outline" size={13} color={theme.warning} /> : null}
          {covered ? (
            <Icon
              name="shield-checkmark"
              size={13}
              color={warranty.soon ? theme.warning : theme.success}
            />
          ) : null}
          {papers > 0 ? <Icon name="attach" size={13} color={theme.mutedForeground} /> : null}
        </View>
        <Text numberOfLines={1} style={[styles.partProduct, { color: theme.mutedForeground }]}>
          {partSummary(part)}
          {part.action === 'TOPPED_UP' ? ' · top-up' : ''}
        </Text>
      </View>
      {life ? (
        <View style={[styles.life, { backgroundColor: theme.background }]}>
          <View
            style={[
              styles.lifeFill,
              { width: `${Math.min(1, life.progress) * 100}%`, backgroundColor: tone },
            ]}
          />
        </View>
      ) : null}
    </PressableScale>
  );
}

/** One of a part's quick actions in its sheet: a drawing over a word. */
function SheetAction({
  icon,
  label,
  destructive = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  destructive?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const ink = destructive ? theme.destructive : theme.foreground;
  return (
    <PressableScale
      onPress={() => {
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      scaleTo={0.95}
      style={[
        styles.sheetAction,
        { backgroundColor: destructive ? theme.destructiveSoft : theme.muted },
      ]}
    >
      <Icon name={icon} size={20} color={ink} />
      <Text numberOfLines={1} style={[styles.sheetActionText, { color: ink }]}>
        {label}
      </Text>
    </PressableScale>
  );
}

/**
 * A part, opened: what is there now as a few facts — when, how far since, its cover — then what
 * was there before, its papers, and what can be done: fit a new one, attach, edit, remove. Every
 * action closes the sheet first, so a confirm draws over the page rather than behind the sheet.
 */
function PartSheet({
  part,
  history,
  vehicle,
  papers,
  actions,
  onReplace,
  onClose,
}: {
  part: PartLike;
  history: readonly PartLike[];
  vehicle: Vehicle;
  papers: readonly VehicleDocument[];
  actions: ReturnType<typeof useLineActions>;
  onReplace: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const warranty = warrantyText(part.warrantyUntil);
  const { driven, since } = wear(part, vehicle);
  const earlier = history.filter((line) => line.id !== part.id);
  const then = (act: () => void) => () => {
    onClose();
    act();
  };
  const facts = [
    { icon: 'calendar-outline' as const, text: since ?? 'Date not recorded', color: undefined },
    driven ? { icon: 'speedometer-outline' as const, text: driven, color: undefined } : null,
    warranty
      ? {
          icon: 'shield-checkmark' as const,
          // The shield already says warranty.
          text: `${warranty.ended ? 'Ended' : 'Until'} ${DATE.format(new Date(`${part.warrantyUntil}T00:00:00`))}`,
          color: warranty.ended
            ? theme.mutedForeground
            : warranty.soon
              ? theme.warning
              : theme.success,
        }
      : null,
  ].filter((fact) => fact !== null);
  return (
    <MenuSheet
      title={positionLabel(part.position)}
      message={`${partSummary(part)}${part.action === 'TOPPED_UP' ? ' · top-up' : ''}`}
      onClose={onClose}
    >
      <View style={styles.facts}>
        {facts.map((fact) => (
          <View key={fact.icon} style={[styles.fact, { backgroundColor: theme.muted }]}>
            <Icon name={fact.icon} size={13} color={fact.color ?? theme.mutedForeground} />
            <Text numberOfLines={1} style={[figure, styles.factText, { color: theme.foreground }]}>
              {fact.text}
            </Text>
          </View>
        ))}
      </View>
      {earlier.length > 0 ? (
        <View style={styles.history}>
          {earlier.map((line) => (
            <PressableScale
              key={line.id}
              onLongPress={then(() => actions.hold(line))}
              accessibilityRole="text"
              accessibilityLabel={`${line.fittedAt ? DATE.format(new Date(line.fittedAt)) : 'Date not recorded'}, ${partSummary(line)}${line.action === 'TOPPED_UP' ? ', top-up' : ''}`}
              accessibilityHint="Hold to edit or remove."
              scaleTo={0.99}
              style={styles.past}
            >
              <View style={[styles.pastDot, { backgroundColor: theme.borderStrong }]} />
              <Text style={[figure, styles.pastDate, { color: theme.mutedForeground }]}>
                {line.fittedAt ? DATE.format(new Date(line.fittedAt)) : '—'}
              </Text>
              <Text
                numberOfLines={1}
                style={[typeScale.caption, { flex: 1, color: theme.foreground }]}
              >
                {partSummary(line)}
                {line.action === 'TOPPED_UP' ? ' · top-up' : ''}
              </Text>
            </PressableScale>
          ))}
        </View>
      ) : null}
      {papers.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.papers}
        >
          {papers.map((paper) => (
            <PressableScale
              key={paper.id}
              onPress={then(() => actions.open(paper))}
              accessibilityRole="button"
              accessibilityLabel={`Open ${paper.title}`}
              scaleTo={0.94}
              style={[styles.paper, { backgroundColor: theme.muted, borderColor: theme.border }]}
            >
              <RemoteImage
                uri={paper.thumbnailUrl}
                cacheKey={`document:${paper.id}`}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                accessibilityIgnoresInvertColors
                fallback={
                  <Icon
                    name={
                      paper.mimeType === 'application/pdf'
                        ? 'document-text-outline'
                        : 'document-outline'
                    }
                    size={20}
                    color={theme.mutedForeground}
                  />
                }
              />
            </PressableScale>
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.sheetActions}>
        <SheetAction icon="add" label="Fit new" onPress={then(onReplace)} />
        <SheetAction icon="attach" label="Attach" onPress={then(() => actions.attach(part))} />
        <SheetAction icon="create-outline" label="Edit" onPress={then(() => actions.edit(part))} />
        <SheetAction
          icon="trash-outline"
          label="Remove"
          destructive
          onPress={then(() => actions.remove(part))}
        />
      </View>
    </MenuSheet>
  );
}

/** The local calendar day of an instant: what the date field shows for it. */
const dayOf = (iso: string) => {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * Recording what is fitted now without an entry — or correcting a line already recorded — as the
 * body of the add-part dialog: the line's fields and, for a line of its own, when it went in and
 * at what reading; a line on an entry keeps the entry's. Sent at once, not queued: a record of
 * the past, typed at leisure.
 */
export function PartForm({
  vehicle,
  position,
  part,
  last,
  products,
  onDone,
}: {
  vehicle: Vehicle;
  position: PartPosition;
  /** The line being corrected; none to record a new one. */
  part?: PartLike;
  /** What is fitted there now, for a new line: offered as "same as last time". */
  last?: RecordedPart;
  products: readonly PartProduct[];
  /** Saved. */
  onDone: () => void;
}) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(() =>
    part ? draftFromPart(part) : draftFor(position, vehicle, last),
  );
  const onEntry = Boolean(part?.eventId);
  const [day, setDay] = useState(() => (part?.fittedAt && !onEntry ? dayOf(part.fittedAt) : ''));
  const [odometer, setOdometer] = useState(() =>
    part?.odometer != null && !onEntry ? String(part.odometer) : '',
  );
  const unit = vehicle.odometerUnit === 'MI' ? 'mi' : 'km';
  const today = localDay();
  const reading = vehicle.currentOdometer;

  const save = useMutation({
    mutationFn: async () => {
      const { id: _id, position: _position, ...line } = toLine(draft);
      const dated = onEntry
        ? {}
        : {
            ...(day ? { fittedAt: stampForDay(day) } : {}),
            ...(odometer ? { odometer: Number(odometer), odometerUnit: vehicle.odometerUnit } : {}),
          };
      if (!part) {
        await api.parts.record(vehicle.id, { parts: [{ ...toLine(draft), ...dated }] });
        return;
      }
      // The whole line as it should read: what this form does not show — its cost, its note —
      // goes back as it was, not cleared.
      const body: UpdatePart = {
        ...line,
        ...dated,
        ...(part.cost
          ? { costAmountMinor: part.cost.amountMinor, costCurrency: part.cost.currency }
          : {}),
        ...(part.notes ? { notes: part.notes } : {}),
      };
      await api.parts.update(vehicle.id, part.id, body);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.parts(vehicle.id) });
      onDone();
    },
  });

  return (
    <>
      <ScrollView
        style={styles.formBody}
        contentContainerStyle={{ gap: spacing.sm }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <PartEditor
          draft={draft}
          products={products}
          onChange={setDraft}
          from={onEntry && part?.fittedAt ? dayOf(part.fittedAt) : day}
          when={
            onEntry ? (
              <View style={[styles.onEntry, { backgroundColor: theme.muted }]}>
                <Icon name="link-outline" size={14} color={theme.mutedForeground} />
                <Text
                  numberOfLines={1}
                  style={[styles.onEntryText, { color: theme.mutedForeground }]}
                >
                  Fitted with its entry · {DATE.format(new Date(part!.fittedAt!))}
                </Text>
              </View>
            ) : (
              <Group label="Fitted">
                <DayChips
                  value={day}
                  onChange={setDay}
                  days={[
                    { label: 'Today', day: today },
                    { label: 'Yesterday', day: localDay({ days: -1 }) },
                  ]}
                  max={today}
                  label="Fitted"
                />
                <View style={styles.reading}>
                  <PillInput
                    icon="speedometer-outline"
                    value={odometer ? Number(odometer).toLocaleString() : ''}
                    onChange={(text) => setOdometer(digitsOnly(text, 9))}
                    placeholder="Odometer"
                    said={`Odometer when fitted, in ${unit}`}
                    unit={unit}
                    keyboardType="number-pad"
                    fill={theme.muted}
                  />
                  {reading !== null ? (
                    // The reading now, for a part fitted today.
                    <Fact
                      label={`Now ${reading.toLocaleString()}`}
                      selected={odometer === String(reading)}
                      onPress={() =>
                        setOdometer(odometer === String(reading) ? '' : String(reading))
                      }
                    />
                  ) : null}
                </View>
              </Group>
            )
          }
        />
      </ScrollView>
      {save.isError ? (
        <Text accessibilityRole="alert" style={[typeScale.caption, { color: theme.destructive }]}>
          {(save.error as Error).message}
        </Text>
      ) : null}
      <Button
        label={part ? 'Save changes' : `Save ${positionLabel(position).toLowerCase()}`}
        icon="checkmark"
        variant="primary"
        size="lg"
        pill
        loading={save.isPending}
        onPress={() => save.mutate()}
      />
    </>
  );
}

/**
 * Which position, when the dialog opens without one: a chip each, in the workshop's order — the
 * drawing and the name, a green dot on one already fitted.
 */
export function PositionPicker({
  positions,
  current,
  onPick,
}: {
  positions: readonly PartPosition[];
  current: ReadonlyMap<string, PartLike>;
  onPick: (position: PartPosition) => void;
}) {
  const theme = useTheme();
  const ordered = PART_GROUPS.flatMap((group) =>
    positions.filter((position) => (partPosition(position)?.group ?? 'OTHER') === group),
  );
  return (
    <ScrollView style={styles.formBody} contentContainerStyle={styles.picks}>
      {ordered.map((position) => {
        const fitted = current.get(position);
        return (
          <PressableScale
            key={position}
            onPress={() => {
              onPick(position);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${positionLabel(position)}${fitted ? `, fitted: ${partSummary(fitted)}` : ''}`}
            scaleTo={0.95}
            style={[styles.pick, { backgroundColor: theme.muted }]}
          >
            <PartIcon position={position} size={16} bare />
            <Text numberOfLines={1} style={[styles.pickText, { color: theme.foreground }]}>
              {positionLabel(position)}
            </Text>
            {fitted ? <View style={[styles.pickDot, { backgroundColor: theme.success }]} /> : null}
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

const NO_PAPERS: readonly VehicleDocument[] = [];

/**
 * The vehicle's parts: what is fitted, a tile each, two to a row in the workshop's order — engine,
 * brakes, tyres — the drawing's colour saying which; a tile opens its sheet. Then every position
 * with nothing recorded as an empty slot, one tap to record what is there now.
 */
export function VehicleParts({ vehicle }: { vehicle: Vehicle }) {
  const theme = useTheme();
  const surface = useSurface();
  const router = useRouter();
  const { query, history, current, positions } = useParts(vehicle);
  const lives = useLives(vehicle.id);
  const [open, setOpen] = useState<string | null>(null);
  const actions = useLineActions(vehicle.id);
  // The Docs tab's own read, so this is the cache, not another request.
  // ponytail: the first page only (25), as the logbook's thumbnails; a partId filter if garages file more.
  const documents = useQuery(documentsQuery(api, vehicle.id));
  const papersByPart = useMemo(() => {
    const byPart = new Map<string, VehicleDocument[]>();
    for (const paper of documents.data?.data ?? []) {
      if (paper.partId && paper.uploadedAt) {
        byPart.set(paper.partId, [...(byPart.get(paper.partId) ?? []), paper]);
      }
    }
    return byPart;
  }, [documents.data]);
  const add = (position?: string) => {
    router.push(partRoute(vehicle.id, position ? { position } : {}));
  };

  if (query.isPending) {
    return (
      <View accessibilityRole="progressbar" accessibilityLabel="Loading parts">
        <Pairs>
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} height={150} radius={CARD.md} />
          ))}
        </Pairs>
      </View>
    );
  }
  if (query.isError && !query.data) {
    return (
      <View style={[styles.empty, { backgroundColor: surface }]}>
        <Text style={[typeScale.caption, { color: theme.mutedForeground, textAlign: 'center' }]}>
          {(query.error as Error).message}
        </Text>
        <Button label="Try again" size="sm" onPress={() => void query.refetch()} />
      </View>
    );
  }

  const fitted = [
    ...PART_GROUPS.flatMap((group) =>
      [...current.keys()]
        .filter(
          (position) =>
            position !== 'OTHER' && (partPosition(position)?.group ?? 'OTHER') === group,
        )
        .map((position) => current.get(position)!),
    ),
    // Anything the list does not name is a line of its own, each its own tile.
    ...history.filter((part) => part.position === 'OTHER'),
  ];
  const slots = [
    ...positions.filter((position) => position !== 'OTHER' && !current.has(position)),
    ...(positions.includes('OTHER') ? (['OTHER'] as const) : []),
  ];
  const opened = fitted.find((part) => part.id === open);
  const linesOf = (part: PartLike) =>
    part.position === 'OTHER' ? [part] : history.filter((line) => line.position === part.position);

  return (
    <View style={{ gap: spacing.lg }}>
      {fitted.length === 0 ? (
        <View style={[styles.empty, { backgroundColor: surface }]}>
          <Icon name="parts" size={30} color={theme.mutedForeground} />
          <Text style={[typeScale.headline, { color: theme.foreground }]}>
            Nothing recorded yet
          </Text>
        </View>
      ) : (
        <Pairs>
          {fitted.map((part) => (
            <PartTile
              key={part.id}
              part={part}
              vehicle={vehicle}
              life={part.position === 'OTHER' ? undefined : lives.get(part.position)}
              papers={papersByPart.get(part.id)?.length ?? 0}
              onPress={() => setOpen(part.id)}
            />
          ))}
        </Pairs>
      )}

      {/* What is not recorded yet, an empty slot each — and Other, for anything the list does not name. */}
      <View style={{ gap: spacing.sm }}>
        <Text style={[styles.slotsHead, { color: theme.mutedForeground }]}>Add a part</Text>
        <View style={styles.slots}>
          {slots.map((position) => (
            <PressableScale
              key={position}
              onPress={() => add(position)}
              accessibilityRole="button"
              accessibilityLabel={`Record ${positionLabel(position).toLowerCase()}`}
              scaleTo={0.95}
              style={[styles.slot, { borderColor: theme.borderStrong }]}
            >
              {position === 'OTHER' ? (
                <Icon name="add" size={15} color={theme.mutedForeground} />
              ) : (
                <PartIcon position={position} size={15} bare />
              )}
              <Text numberOfLines={1} style={[styles.slotText, { color: theme.foreground }]}>
                {position === 'OTHER' ? 'Other' : positionLabel(position)}
              </Text>
            </PressableScale>
          ))}
        </View>
      </View>

      {opened ? (
        <PartSheet
          part={opened}
          history={linesOf(opened)}
          vehicle={vehicle}
          papers={papersByPart.get(opened.id) ?? NO_PAPERS}
          actions={actions}
          onReplace={() => add(opened.position)}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </View>
  );
}

/** How many of an entry's lines its timeline row shows before "+N". */
const CHIPS = 3;

/**
 * An entry's lines on its timeline row: one small chip each — the position's glyph, its name and
 * what went in ("Engine oil 4.2 L") — the first few, then how many more. The product is on the
 * entry's own screen.
 */
export function PartChips({ lines }: { lines: readonly PartLike[] }) {
  const theme = useTheme();
  const more = lines.length - CHIPS;
  return (
    <View style={styles.partChips}>
      {lines.slice(0, CHIPS).map((part) => {
        const amount = [
          part.action === 'TOPPED_UP' ? 'top-up' : null,
          partAmount(part.quantity, part.unit),
        ]
          .filter(Boolean)
          .join(' ');
        return (
          <View key={part.id} style={[styles.partChip, { backgroundColor: theme.muted }]}>
            <PartIcon position={part.position} size={12} bare />
            <Text numberOfLines={1} style={[styles.chipLabel, { color: theme.foreground }]}>
              {positionLabel(part.position)}
            </Text>
            {amount ? (
              <Text style={[figure, styles.chipAmount, { color: theme.mutedForeground }]}>
                {amount}
              </Text>
            ) : null}
          </View>
        );
      })}
      {more > 0 ? (
        <View style={[styles.partChip, { backgroundColor: theme.muted }]}>
          <Text style={[figure, styles.chipAmount, { color: theme.mutedForeground }]}>+{more}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** An entry's own lines, for its screen: what went in with it. Nothing when it has none. */
export function EntryParts({
  vehicleId,
  eventId,
  label,
  index = 0,
}: {
  vehicleId: string;
  eventId: string;
  /** The heading over the card, drawn by the screen in its own style. */
  label: ReactNode;
  /** Its place in the screen's entrance. */
  index?: number;
}) {
  const theme = useTheme();
  const parts = useQuery(partsQuery(api, vehicleId));
  const lines = (parts.data?.data ?? []).filter((part) => part.eventId === eventId);
  if (lines.length === 0) return null;
  /*
   * A rail of part cards (user, 2026-12-02: "creative, not a generic grid"): each part's drawing
   * large, what it is, the product, and how much went in on a chip in the part's own tint.
   */
  return (
    <Rise index={index} style={styles.entry}>
      {label}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.entryRail}
        contentContainerStyle={styles.entryRailInner}
      >
        {lines.map((part) => {
          const tint = groupTint(theme, part.position) ?? theme.mutedForeground;
          // One of a piece says nothing a chip should.
          const single = part.quantity === 1 && (!part.unit || part.unit === 'PIECE');
          const amount = single ? null : partAmount(part.quantity, part.unit);
          return (
            <View
              key={part.id}
              accessible
              accessibilityLabel={`${positionLabel(part.position)}: ${partSummary(part)}`}
              style={[styles.entryCard, cardSurface(theme)]}
            >
              <View style={styles.entryTop}>
                <PartIcon position={part.position} size={44} />
                {amount ? (
                  <View style={[styles.entryChip, { backgroundColor: `${tint}1F` }]}>
                    <Text numberOfLines={1} style={[figure, styles.entryChipText, { color: tint }]}>
                      {amount}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={[styles.lineLabel, { color: theme.mutedForeground }]}>
                {positionLabel(part.position)}
                {part.action === 'TOPPED_UP' ? ' · top-up' : ''}
              </Text>
              <Text numberOfLines={2} style={[styles.entryName, { color: theme.foreground }]}>
                {partName(part) ?? 'Product not recorded'}
              </Text>
            </View>
          );
        })}
      </ScrollView>
    </Rise>
  );
}

const styles = StyleSheet.create({
  partTile: { flex: 1, ...leaf('md'), padding: 12, gap: 10 },
  partHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  partTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  partName: { flexShrink: 1, fontSize: 14, lineHeight: 18, fontWeight: '600', letterSpacing: -0.2 },
  partProduct: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
  life: { height: 4, borderRadius: 2, overflow: 'hidden' },
  lifeFill: { height: '100%', borderRadius: 2 },
  partWear: {
    flexShrink: 1,
    alignItems: 'flex-end',
    justifyContent: 'center',
    marginLeft: 8,
    minHeight: 36,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderCurve: 'continuous',
  },
  wearLine: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: 14,
    maxWidth: '100%',
  },
  factText: { flexShrink: 1, fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  history: { gap: 2 },
  past: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 30 },
  pastDot: { width: 6, height: 6, borderRadius: 3 },
  pastDate: { width: 92, fontSize: 12, lineHeight: 16 },
  papers: { gap: 6 },
  sheetActions: { flexDirection: 'row', gap: spacing.sm },
  sheetAction: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 68,
    borderRadius: 16,
  },
  sheetActionText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  slotsHead: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  slots: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  slot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  slotText: { fontSize: 13, lineHeight: 17, fontWeight: '600' },
  empty: { ...leaf('md'), alignItems: 'center', gap: spacing.sm, padding: spacing.xl },
  card: { ...leaf('md'), overflow: 'hidden' },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: 14 + 36 + spacing.md },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  lineHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  lineLabel: { flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  product: { fontSize: 15, lineHeight: 20, fontWeight: '600', letterSpacing: -0.2 },
  same: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 17,
    paddingHorizontal: 6,
    borderRadius: 999,
  },
  sameText: { fontSize: 10, lineHeight: 13, fontWeight: '700' },
  remove: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  editor: { paddingHorizontal: 14, paddingBottom: 14 },
  chips: { gap: 6 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  paper: {
    width: 48,
    height: 48,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wearFigure: {
    flexShrink: 1,
    fontSize: 15,
    lineHeight: 18,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  wearUnit: { fontSize: 10.5, lineHeight: 13, fontWeight: '600', opacity: 0.6 },
  wearAge: { fontSize: 10.5, lineHeight: 13, fontWeight: '500', opacity: 0.6 },
  // The add-part dialog: separate muted field cards, Add vehicle's look.
  formBody: { flexShrink: 1 },
  editorBody: { gap: spacing.md },
  group: { gap: 8 },
  groupHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  groupLabel: { flexShrink: 1, fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  // The product's label: brand over name, a tear line, then the spec pills.
  label: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    borderRadius: radius.xl,
    borderCurve: 'continuous',
    borderWidth: 1,
  },
  labelInput: { paddingVertical: 0, paddingHorizontal: 0, margin: 0 },
  labelBrand: { fontSize: 13, lineHeight: 18, fontWeight: '700', letterSpacing: 0.1 },
  labelName: { fontSize: 21, lineHeight: 27, fontWeight: '700', letterSpacing: -0.5 },
  // A dashed rule: Android draws a dash only round a whole box, so a box cut to its top edge.
  tear: { height: 1, overflow: 'hidden', marginTop: 10, marginBottom: 12 },
  tearLine: { height: 2, borderWidth: 1, borderStyle: 'dashed', borderRadius: 1 },
  pill: {
    flexGrow: 1,
    flexBasis: 100,
    minWidth: 0,
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 17,
  },
  pillInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    fontWeight: '600',
    paddingVertical: 0,
    paddingHorizontal: 0,
    margin: 0,
  },
  pillUnit: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  amount: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    borderRadius: 28,
  },
  amountMiddle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 4,
  },
  amountFigure: {
    minWidth: 30,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: -0.6,
    textAlign: 'center',
    paddingVertical: 0,
    paddingHorizontal: 0,
    margin: 0,
  },
  amountUnit: { fontSize: 14, lineHeight: 18, fontWeight: '600' },
  stepKey: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  onEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    alignSelf: 'flex-start',
  },
  onEntryText: { fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  picks: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pick: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 38,
    paddingLeft: 11,
    paddingRight: 13,
    borderRadius: 19,
  },
  pickText: { fontSize: 13.5, lineHeight: 18, fontWeight: '600' },
  pickDot: { width: 6, height: 6, borderRadius: 3, marginLeft: -1 },
  entry: { gap: 10 },
  // Out to the page's edges, so the cards scroll under them rather than stopping short.
  entryRail: { marginHorizontal: -spacing.lg },
  entryRailInner: { gap: 10, paddingHorizontal: spacing.lg },
  entryCard: { width: 150, ...leaf('md'), padding: 12, gap: 4 },
  entryTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  entryChip: { height: 22, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 11 },
  entryChipText: { fontSize: 11.5, lineHeight: 15, fontWeight: '700' },
  entryName: { fontSize: 14, lineHeight: 19, fontWeight: '600', letterSpacing: -0.2 },
  partChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  partChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 6,
    maxWidth: '100%',
  },
  chipLabel: { flexShrink: 1, fontSize: 11, lineHeight: 14, fontWeight: '600' },
  chipAmount: { fontSize: 10.5, lineHeight: 14, fontWeight: '500', letterSpacing: -0.2 },
});
