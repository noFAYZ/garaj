/**
 * What this phone has saved and the server has not yet answered for, drawn into the server's own
 * answers — so an entry made with no signal is in the logbook, the odometer, the month's spend,
 * the Stats ledger and the reminders the moment it is saved, not when the network allows.
 *
 * The server stays the one that calculates. Every screen still reads the server's answer (kept on
 * disk, so it is there offline); these functions only lay the queued writes over it, the way the
 * server will apply them: a fill-up's cost becomes an expense filed by `categoryForEventType`, a
 * service restarts its schedule's clock through `computeNextDue` — the same code the API runs.
 * Once the server's next answer includes a write (`sentAt` before the data's own time), it is the
 * server's copy that shows, and the overlay for that write falls away.
 *
 * Pure on purpose: no React, no storage, no network, so the rules are tested off-device
 * (`overlay.test.ts`). `useLocalQuery` (`local-query.ts`) is the one place screens meet them.
 *
 * The derived reports follow the same rule: fuel economy is measured from the cached fills by the
 * API's own `usageSeries`, health re-scores its maintenance and task parts with `computeHealth`.
 * Distance per year adds the queued readings' share; the value summary takes a purchase price
 * changed here.
 */

import type { Page } from '@vehicle-os/api-client';
import type {
  Dashboard,
  CostTrends,
  Expense,
  Garage,
  MaintenancePlan,
  MonthlySpend,
  Notification,
  PlannedItem,
  Task,
  Trip,
  TripInput,
  UpdateEvent,
  UserProfile,
  ValuationSummary,
  Vehicle,
  VehicleActivity,
  VehicleEvent,
  VehicleHealth,
  VehiclePart,
  VehicleParts,
} from '@vehicle-os/contracts';
import {
  baselineAfterCompletion,
  categoryForEventType,
  computeHealth,
  computeNextDue,
  distancePerYear,
  healthTotals,
  measuredInNote,
  usageSeries,
  VEHICLE_TYPE_CAPABILITIES,
  type DistanceUnit,
} from '@vehicle-os/domain';
import type { PendingWrite, SentWrite } from './offline';

export type Write = PendingWrite | SentWrite;

/** An entry drawn from a queued write, marked so a screen can say it is not on the server yet. */
export type LocalEvent = VehicleEvent & { local: { writeId: string; error?: string } };
export type LocalPart = VehiclePart & { local?: true };

/** What an overlay may need beyond the data in front of it. */
export interface OverlayContext {
  /** A vehicle as the cache last had it, for its odometer, unit and name. */
  vehicle?: (vehicleId: string) => Vehicle | undefined;
  /** A vehicle's logbook as cached, and when it was read: its planned list is what health scores. */
  activity?: (vehicleId: string) => { data: VehicleActivity; at: number } | undefined;
  /** A vehicle's widest cached ledger, and when it was read: the fills economy is measured from. */
  ledger?: (vehicleId: string) => { rows: readonly Expense[]; at: number } | undefined;
  /** A vehicle's widest cached readings, and when they were read: distance per year's evidence. */
  readings?: (
    vehicleId: string,
  ) => { rows: readonly { occurredAt: string; odometer: number | null }[]; at: number } | undefined;
  now?: Date;
}

/* ——— Which writes count ——— */

/** Still to be reflected in data read at `at`: unsent, or sent after that read. */
const shows = (write: Write, at: number) => !('sentAt' in write) || write.sentAt > at;
/** Reflected, and not refused: what figures and states are computed from. */
const counts = (write: Write, at: number) => shows(write, at) && !write.error;

const iso = (ms: number) => new Date(ms).toISOString();

const money = (amountMinor: number | null | undefined, currency: string | null | undefined) =>
  amountMinor !== null && amountMinor !== undefined && currency ? { amountMinor, currency } : null;

/** Newest first by when it happened — the server's order for the logbook and the ledger. */
const newestFirst =
  <T>(at: (item: T) => string) =>
  (a: T, b: T) =>
    Date.parse(at(b)) - Date.parse(at(a));

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** The API's `displayName`: the nickname, else year make model, else the kind. */
export function vehicleName(vehicle: {
  nickname?: string | null;
  year?: number | null;
  make?: string | null;
  model?: string | null;
  vehicleType: string;
}): string {
  if (vehicle.nickname?.trim()) return vehicle.nickname.trim();
  const parts = [vehicle.year?.toString(), vehicle.make, vehicle.model].filter(
    (part): part is string => Boolean(part?.trim()),
  );
  return parts.length > 0 ? parts.join(' ') : titleCase(vehicle.vehicleType);
}

/* ——— Entries: what an event or service write will become ——— */

interface Entry {
  readonly write: Write;
  readonly vehicleId: string;
  readonly event: LocalEvent;
  /** The expense the server files beside it, when it has a cost. */
  readonly expense: Expense | null;
}

function tripOf(input: TripInput | null | undefined, odometer: number | null): Trip | null {
  if (!input) return null;
  const distance =
    input.distance ??
    (input.startOdometer !== null && input.startOdometer !== undefined && odometer !== null
      ? odometer - input.startOdometer
      : null);
  if (distance === null || distance <= 0) return null;
  const rate = money(input.rateMinor, input.rateCurrency);
  return {
    purpose: input.purpose,
    startOdometer: input.startOdometer ?? null,
    distance,
    rate,
    deduction: rate
      ? { amountMinor: Math.round(distance * rate.amountMinor), currency: rate.currency }
      : null,
  };
}

/** The expense `mirror-event-expense` files for an event with a cost. */
function mirrorOf(
  event: VehicleEvent,
  writeId: string,
  category = categoryForEventType(event.eventType),
): Expense | null {
  if (!event.cost) return null;
  const measured =
    event.eventType === 'FUEL' || event.eventType === 'CHARGE'
      ? measuredInNote(event.description)
      : null;
  return {
    id: `local-expense-${writeId}`,
    vehicleId: event.vehicleId,
    eventId: event.id,
    category,
    description: event.title,
    vendor: event.provider,
    amount: event.cost,
    occurredAt: event.occurredAt,
    odometer: event.odometer,
    odometerUnit: event.odometerUnit,
    fuelType: null,
    quantity: measured && event.eventType !== 'CHARGE' ? measured.quantity : null,
    quantityUnit: measured && event.eventType !== 'CHARGE' ? measured.unit : null,
    latitude: null,
    longitude: null,
    energyKwh: measured && event.eventType === 'CHARGE' ? measured.quantity : null,
    isFullTank: measured?.fullTank ? true : null,
    createdAt: event.createdAt,
    updatedAt: event.updatedAt,
  };
}

/**
 * The entry a write becomes, or null for a write that makes none. `planTitle` names a completed
 * schedule, as the server titles its service; without it the work done stands in.
 */
function entryOf(write: Write, planTitle?: (planId: string) => string | undefined): Entry | null {
  const stamp = iso(write.queuedAt);
  const local = { writeId: write.id, ...(write.error ? { error: write.error } : {}) };
  if (write.kind === 'event') {
    const body = write.body;
    const odometer = body.odometer ?? null;
    const event: LocalEvent = {
      // The id the form chose, so the server's copy replaces this one in place.
      id: typeof body.id === 'string' ? body.id : `local-${write.id}`,
      vehicleId: write.vehicleId,
      eventType: body.eventType,
      title: body.title,
      description: body.description ?? null,
      occurredAt: body.occurredAt,
      odometer,
      odometerUnit: body.odometerUnit ?? null,
      engineHours: body.engineHours ?? null,
      cost: money(body.costAmountMinor, body.costCurrency),
      provider: body.provider ?? null,
      trip: tripOf(body.trip, odometer),
      location: body.location ?? null,
      route: body.route ?? null,
      source: 'USER',
      createdBy: null,
      createdAt: stamp,
      updatedAt: stamp,
      local,
    };
    return { write, vehicleId: write.vehicleId, event, expense: mirrorOf(event, write.id) };
  }
  if (write.kind === 'maintenance' || write.kind === 'maintenance-log') {
    const body = write.body;
    const parts = body.partsCostAmountMinor;
    const labour = body.laborCostAmountMinor;
    const total = parts === undefined && labour === undefined ? null : (parts ?? 0) + (labour ?? 0);
    const title =
      write.kind === 'maintenance-log'
        ? write.body.title
        : (planTitle?.(write.planId) ?? body.workPerformed ?? 'Service');
    const event: LocalEvent = {
      // The server names the service's event itself; this one gives way once a read includes it.
      id: `local-${write.id}`,
      vehicleId: write.vehicleId,
      eventType: 'MAINTENANCE',
      title,
      description: body.workPerformed?.trim() || null,
      occurredAt: body.performedAt,
      odometer: body.odometer ?? null,
      odometerUnit: body.odometerUnit ?? null,
      engineHours: body.engineHours ?? null,
      cost: total === null ? null : money(total, body.costCurrency),
      provider: body.provider?.trim() || null,
      trip: null,
      location: null,
      route: null,
      source: 'USER',
      createdBy: null,
      createdAt: stamp,
      updatedAt: stamp,
      local,
    };
    return {
      write,
      vehicleId: write.vehicleId,
      event,
      expense: mirrorOf(event, write.id, 'MAINTENANCE'),
    };
  }
  return null;
}

function entriesFor(
  writes: readonly Write[],
  at: number,
  vehicleId: string | null,
  planTitle?: (planId: string) => string | undefined,
): Entry[] {
  return writes.flatMap((write) => {
    if (!shows(write, at)) return [];
    const entry = entryOf(write, planTitle);
    return entry && (vehicleId === null || entry.vehicleId === vehicleId) ? [entry] : [];
  });
}

/* ——— Edits and deletes of entries the server has ——— */

interface EventChanges {
  readonly deleted: ReadonlySet<string>;
  readonly updates: ReadonlyMap<string, UpdateEvent>;
}

function eventChanges(writes: readonly Write[], at: number): EventChanges {
  const deleted = new Set<string>();
  const updates = new Map<string, UpdateEvent>();
  for (const write of writes) {
    if (!counts(write, at)) continue;
    if (write.kind === 'event-delete') deleted.add(write.eventId);
    if (write.kind === 'event-update') {
      updates.set(write.eventId, { ...updates.get(write.eventId), ...write.body });
    }
  }
  return { deleted, updates };
}

const hasEventChanges = (changes: EventChanges) =>
  changes.deleted.size > 0 || changes.updates.size > 0;

/** An entry as a pending correction will leave it. */
function updated<T extends VehicleEvent>(event: T, body: UpdateEvent): T {
  const next: T = { ...event };
  if (body.eventType !== undefined) next.eventType = body.eventType;
  if (body.title !== undefined) next.title = body.title;
  if (body.description !== undefined) next.description = body.description;
  if (body.occurredAt !== undefined) next.occurredAt = body.occurredAt;
  if (body.odometer !== undefined) next.odometer = body.odometer;
  if (body.odometerUnit !== undefined) next.odometerUnit = body.odometerUnit;
  if (body.engineHours !== undefined) next.engineHours = body.engineHours;
  if (body.costAmountMinor !== undefined) {
    next.cost = money(body.costAmountMinor, body.costCurrency ?? event.cost?.currency);
  }
  if (body.provider !== undefined) next.provider = body.provider;
  if (body.trip !== undefined) next.trip = tripOf(body.trip, next.odometer);
  if (body.location !== undefined) next.location = body.location;
  if (body.route !== undefined) next.route = body.route;
  return next;
}

/** Deletes and corrections laid over a list of entries; nothing added. */
export function patchEvents<T extends VehicleEvent>(
  events: readonly T[],
  writes: readonly Write[],
  at: number,
): readonly T[] {
  const changes = eventChanges(writes, at);
  if (!hasEventChanges(changes)) return events;
  return events.flatMap((event) => {
    if (changes.deleted.has(event.id)) return [];
    const body = changes.updates.get(event.id);
    return [body ? updated(event, body) : event];
  });
}

/* ——— The logbook ——— */

/**
 * A vehicle's entries with this phone's queued ones in their places, by date: the server's
 * order, so an entry made today about last week sits in last week. `eventTypes` is the feed's
 * filter, when it has one.
 */
export function overlayEvents(
  events: readonly VehicleEvent[],
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  options: {
    planTitle?: (planId: string) => string | undefined;
    eventTypes?: readonly string[];
  } = {},
): readonly VehicleEvent[] {
  const fresh = entriesFor(writes, at, vehicleId, options.planTitle)
    .map((entry) => entry.event)
    .filter((event) => !options.eventTypes?.length || options.eventTypes.includes(event.eventType));
  const patched = patchEvents(events, writes, at);
  if (fresh.length === 0) return patched;
  const known = new Set(patched.map((event) => event.id));
  const added = patchEvents(fresh, writes, at).filter((event) => !known.has(event.id));
  if (added.length === 0) return patched;
  // `sort` on a copy: Hermes has no `toSorted`.
  return [...added, ...patched].sort(newestFirst((event) => event.occurredAt));
}

/* ——— Vehicles ——— */

/** The highest reading queued for a vehicle in its own unit: what `raiseOdometer` will do. */
function raised(vehicle: Vehicle, entries: readonly Entry[]): Vehicle {
  let odometer = vehicle.currentOdometer;
  let hours = vehicle.currentEngineHours;
  for (const { event } of entries) {
    if (event.local.error) continue;
    const sameUnit = !event.odometerUnit || event.odometerUnit === vehicle.odometerUnit;
    if (event.odometer !== null && sameUnit && (odometer === null || event.odometer > odometer)) {
      odometer = event.odometer;
    }
    if (event.engineHours !== null && (hours === null || event.engineHours > hours)) {
      hours = event.engineHours;
    }
  }
  return odometer === vehicle.currentOdometer && hours === vehicle.currentEngineHours
    ? vehicle
    : { ...vehicle, currentOdometer: odometer, currentEngineHours: hours };
}

/** A vehicle added on this phone, as the server will describe it. */
export function vehicleFromCreate(
  write: Extract<Write, { kind: 'vehicle-create' }>,
): Vehicle | null {
  const body = write.body;
  if (typeof body.id !== 'string') return null;
  const stamp = iso(write.queuedAt);
  return {
    id: body.id,
    garageId: body.garageId,
    vehicleType: body.vehicleType,
    status: 'ACTIVE',
    nickname: body.nickname ?? null,
    make: body.make ?? null,
    model: body.model ?? null,
    variant: body.variant ?? null,
    year: body.year ?? null,
    color: body.color ?? null,
    displayName: vehicleName(body),
    identificationNumber: body.identificationNumber ?? null,
    registrationIdentifier: body.registrationIdentifier ?? null,
    purchaseDate: body.purchaseDate ?? null,
    purchasePrice: money(body.purchasePriceAmountMinor, body.purchasePriceCurrency),
    currentOdometer: body.currentOdometer ?? null,
    odometerUnit: body.odometerUnit ?? 'KM',
    currentEngineHours: body.currentEngineHours ?? null,
    primaryPhoto: null,
    specs: (body.specs ?? {}) as Vehicle['specs'],
    capabilities: [...VEHICLE_TYPE_CAPABILITIES[body.vehicleType]],
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** A vehicle with its queued edits and the readings queued against it. */
export function overlayVehicle(
  vehicle: Vehicle | undefined,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
): Vehicle | undefined {
  let next = vehicle;
  for (const write of writes) {
    if (!counts(write, at)) continue;
    if (!next && write.kind === 'vehicle-create' && write.body.id === vehicleId) {
      next = vehicleFromCreate(write) ?? undefined;
    }
    if (next && write.kind === 'vehicle-update' && write.vehicleId === vehicleId) {
      next = editedVehicle(next, write.body);
    }
  }
  return next ? raised(next, entriesFor(writes, at, vehicleId)) : next;
}

function editedVehicle(
  vehicle: Vehicle,
  body: Extract<Write, { kind: 'vehicle-update' }>['body'],
): Vehicle {
  const {
    purchasePriceAmountMinor,
    purchasePriceCurrency,
    specs,
    primaryPhotoId: _photo,
    ...fields
  } = body;
  const next = { ...vehicle } as Vehicle & Record<string, unknown>;
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) next[key] = value;
  }
  if (purchasePriceAmountMinor !== undefined) {
    next.purchasePrice = money(
      purchasePriceAmountMinor,
      purchasePriceCurrency ?? vehicle.purchasePrice?.currency,
    );
  }
  if (specs) {
    const merged: Record<string, unknown> = { ...(vehicle.specs as Record<string, unknown>) };
    for (const [key, value] of Object.entries(specs)) {
      if (value === null) delete merged[key];
      else merged[key] = value;
    }
    next.specs = merged as Vehicle['specs'];
  }
  next.displayName = vehicleName(next);
  return next;
}

/** The garage's vehicles: added, edited and archived on this phone, filters respected. */
export function overlayVehicles(
  page: Page<Vehicle>,
  writes: readonly Write[],
  at: number,
  filters: { garageId?: unknown; status?: unknown; vehicleType?: unknown } = {},
): Page<Vehicle> {
  const archived = new Set(
    writes.flatMap((write) =>
      counts(write, at) && write.kind === 'vehicle-archive' ? [write.vehicleId] : [],
    ),
  );
  const known = new Set(page.data.map((vehicle) => vehicle.id));
  const added = writes.flatMap((write) => {
    if (!counts(write, at) || write.kind !== 'vehicle-create') return [];
    const vehicle = vehicleFromCreate(write);
    return vehicle && !known.has(vehicle.id) ? [vehicle] : [];
  });
  const touched = writes.some(
    (write) =>
      shows(write, at) &&
      (write.kind === 'vehicle-update' ||
        write.kind === 'event' ||
        write.kind === 'maintenance' ||
        write.kind === 'maintenance-log'),
  );
  if (archived.size === 0 && added.length === 0 && !touched) return page;

  const data = [...page.data, ...added]
    .filter((vehicle) => !archived.has(vehicle.id))
    .map((vehicle) => overlayVehicle(vehicle, writes, vehicle.id, at)!)
    .filter(
      (vehicle) =>
        (filters.garageId === undefined || vehicle.garageId === filters.garageId) &&
        (filters.status === undefined || vehicle.status === filters.status) &&
        (filters.vehicleType === undefined || vehicle.vehicleType === filters.vehicleType),
    );
  return { ...page, data };
}

/* ——— Reminders: schedules and tasks ——— */

/** A schedule as a service completed on this phone leaves it: its clock restarted. */
function completed(
  plan: MaintenancePlan,
  vehicle: Vehicle | undefined,
  entries: readonly Entry[],
  now: Date,
): MaintenancePlan {
  const done = entries
    .filter(
      (entry) =>
        !entry.event.local.error &&
        entry.write.kind === 'maintenance' &&
        entry.write.planId === plan.id,
    )
    .sort(newestFirst((entry) => entry.event.occurredAt))[0];
  if (!done && !vehicle) return plan;

  const unit: DistanceUnit = vehicle?.odometerUnit ?? plan.intervalDistanceUnit ?? 'KM';
  const baseline = done
    ? baselineAfterCompletion({
        performedAt: new Date(done.event.occurredAt),
        odometer: done.event.odometer,
        odometerUnit: done.event.odometerUnit,
        engineHours: done.event.engineHours,
        vehicleOdometerUnit: unit,
      })
    : null;
  // A completion with no reading keeps the distance it was last done at, as the server does.
  const lastPerformedAt =
    baseline?.lastPerformedAt ?? (plan.lastPerformedAt ? new Date(plan.lastPerformedAt) : null);
  const lastPerformedOdometer = baseline?.lastPerformedOdometer ?? plan.lastPerformedOdometer;
  const lastPerformedEngineHours =
    baseline?.lastPerformedEngineHours ?? plan.lastPerformedEngineHours;
  const due = computeNextDue(
    { ...plan, lastPerformedAt, lastPerformedOdometer, lastPerformedEngineHours },
    {
      currentOdometer: vehicle?.currentOdometer ?? null,
      odometerUnit: unit,
      currentEngineHours: vehicle?.currentEngineHours ?? null,
    },
    now,
  );
  return {
    ...plan,
    lastPerformedAt: lastPerformedAt?.toISOString() ?? null,
    lastPerformedOdometer,
    lastPerformedEngineHours,
    ...due,
  };
}

/** A schedule made on this phone. */
function planFromCreate(
  write: Extract<Write, { kind: 'plan-create' }>,
  vehicle: Vehicle | undefined,
  now: Date,
): MaintenancePlan | null {
  const body = write.body;
  if (typeof body.id !== 'string') return null;
  const stamp = iso(write.queuedAt);
  const unit: DistanceUnit = vehicle?.odometerUnit ?? body.intervalDistanceUnit ?? 'KM';
  // Creation seeds the baseline from the vehicle when none is given, as the server does.
  const lastPerformedAt = body.lastPerformedAt ?? stamp;
  const lastPerformedOdometer = body.lastPerformedOdometer ?? vehicle?.currentOdometer ?? null;
  const lastPerformedEngineHours =
    body.lastPerformedEngineHours ?? vehicle?.currentEngineHours ?? null;
  const intervals = {
    intervalDistance: body.intervalDistance ?? null,
    intervalDistanceUnit: body.intervalDistanceUnit ?? null,
    intervalMonths: body.intervalMonths ?? null,
    intervalEngineHours: body.intervalEngineHours ?? null,
  };
  const due = computeNextDue(
    {
      ...intervals,
      lastPerformedAt: new Date(lastPerformedAt),
      lastPerformedOdometer,
      lastPerformedEngineHours,
    },
    {
      currentOdometer: vehicle?.currentOdometer ?? null,
      odometerUnit: unit,
      currentEngineHours: vehicle?.currentEngineHours ?? null,
    },
    now,
  );
  return {
    id: body.id,
    vehicleId: write.vehicleId,
    title: body.title,
    description: body.description ?? null,
    priority: body.priority ?? 'MEDIUM',
    ...intervals,
    lastPerformedAt,
    lastPerformedOdometer,
    lastPerformedEngineHours,
    ...due,
    isActive: true,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

/** A task made on this phone. */
function taskFromCreate(
  write: Extract<Write, { kind: 'task-create' }>,
  vehicle: Vehicle | undefined,
): Task | null {
  const body = write.body;
  if (typeof body.id !== 'string') return null;
  const stamp = iso(write.queuedAt);
  return {
    id: body.id,
    garageId: body.garageId,
    vehicleId: body.vehicleId ?? null,
    vehicleName: vehicle?.displayName ?? null,
    maintenancePlanId: body.maintenancePlanId ?? null,
    title: body.title,
    description: body.description ?? null,
    status: body.status ?? 'TODO',
    priority: body.priority ?? 'MEDIUM',
    category: body.category ?? 'MAINTENANCE',
    dueDate: body.dueDate ?? null,
    dueOdometer: body.dueOdometer ?? null,
    assigneeId: body.assigneeId ?? null,
    assigneeName: null,
    estimatedCost: money(body.estimatedCostAmountMinor, body.costCurrency),
    actualCost: null,
    completedAt: null,
    createdAt: stamp,
    updatedAt: stamp,
  };
}

const BAND = { OVERDUE: 0, DUE_SOON: 1, OK: 2, UNSCHEDULED: 3 } as const;
const DUE_SOON_DAYS = 14;

/** The API's `orderPlanned`: most urgent first, nearer dates first within a band. */
function orderPlanned(items: PlannedItem[], now: Date): PlannedItem[] {
  const today = now.toISOString().slice(0, 10);
  const band = (item: PlannedItem) => {
    if (item.kind === 'SCHEDULE') return BAND[item.schedule.status];
    const due = item.task.dueDate;
    if (!due) return BAND.UNSCHEDULED;
    if (due < today) return BAND.OVERDUE;
    const days = Math.round(
      (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
    );
    return days <= DUE_SOON_DAYS ? BAND.DUE_SOON : BAND.OK;
  };
  const dateOf = (item: PlannedItem) =>
    item.kind === 'SCHEDULE' ? item.schedule.nextDueDate : item.task.dueDate;
  return items.sort((a, b) => {
    const order = band(a) - band(b);
    if (order !== 0) return order;
    const left = dateOf(a);
    const right = dateOf(b);
    if (left === right) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    return left < right ? -1 : 1;
  });
}

const OPEN = (status: Task['status']) => status !== 'COMPLETED' && status !== 'CANCELLED';

/** What is coming up for a vehicle, with schedules and tasks made, done or ticked off here. */
export function overlayPlanned(
  planned: readonly PlannedItem[],
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  context: OverlayContext = {},
): readonly PlannedItem[] {
  const relevant = writes.some(
    (write) =>
      counts(write, at) &&
      (write.kind === 'task-status' ||
        ('vehicleId' in write &&
          write.vehicleId === vehicleId &&
          ['maintenance', 'plan-create', 'task-create', 'event', 'maintenance-log'].includes(
            write.kind,
          ))),
  );
  if (!relevant) return planned;

  const now = context.now ?? new Date();
  const vehicle = overlayVehicle(context.vehicle?.(vehicleId), writes, vehicleId, at);
  const entries = entriesFor(writes, at, vehicleId);
  const status = new Map<string, Task['status']>();
  for (const write of writes) {
    if (counts(write, at) && write.kind === 'task-status') status.set(write.taskId, write.status);
  }

  const known = new Set(
    planned.map((item) => (item.kind === 'SCHEDULE' ? item.schedule.id : item.task.id)),
  );
  const items: PlannedItem[] = [];
  for (const item of planned) {
    if (item.kind === 'SCHEDULE') {
      items.push({ kind: 'SCHEDULE', schedule: completed(item.schedule, vehicle, entries, now) });
      continue;
    }
    const next = status.get(item.task.id) ?? item.task.status;
    if (OPEN(next))
      items.push(
        next === item.task.status ? item : { kind: 'TASK', task: { ...item.task, status: next } },
      );
  }
  for (const write of writes) {
    if (!counts(write, at)) continue;
    if (
      write.kind === 'plan-create' &&
      write.vehicleId === vehicleId &&
      !known.has(String(write.body.id))
    ) {
      const plan = planFromCreate(write, vehicle, now);
      if (plan) items.push({ kind: 'SCHEDULE', schedule: completed(plan, vehicle, entries, now) });
    }
    if (
      write.kind === 'task-create' &&
      write.vehicleId === vehicleId &&
      !known.has(String(write.body.id))
    ) {
      const task = taskFromCreate(write, vehicle);
      const next = task ? (status.get(task.id) ?? task.status) : null;
      if (task && next && OPEN(next)) items.push({ kind: 'TASK', task: { ...task, status: next } });
    }
  }
  return orderPlanned(items, now);
}

/** A vehicle's activity: its logbook and what is coming up, both with this phone's writes. */
export function overlayActivity(
  activity: VehicleActivity,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  filters: { eventType?: unknown } = {},
  context: OverlayContext = {},
): VehicleActivity {
  const titles = new Map(
    activity.planned.flatMap((item) =>
      item.kind === 'SCHEDULE' ? [[item.schedule.id, item.schedule.title] as const] : [],
    ),
  );
  const eventTypes = Array.isArray(filters.eventType) ? (filters.eventType as string[]) : undefined;
  const data = overlayEvents(activity.done.data, writes, vehicleId, at, {
    planTitle: (id) => titles.get(id),
    eventTypes,
  });
  const planned = overlayPlanned(activity.planned, writes, vehicleId, at, context);
  if (data === activity.done.data && planned === activity.planned) return activity;
  return { planned: [...planned], done: { ...activity.done, data: [...data] } };
}

/** One entry, as its queued create, corrections or delete leave it. */
export function overlayEvent(
  event: VehicleEvent | undefined,
  writes: readonly Write[],
  vehicleId: string,
  eventId: string,
  at: number,
): VehicleEvent | undefined {
  const changes = eventChanges(writes, at);
  if (changes.deleted.has(eventId)) return undefined;
  const base =
    event ?? entriesFor(writes, at, vehicleId).find((entry) => entry.event.id === eventId)?.event;
  const body = changes.updates.get(eventId);
  return base && body ? updated(base, body) : base;
}

/* ——— Money ——— */

/** The expenses the queued entries will file, with corrections and deletes applied. */
function localExpenses(writes: readonly Write[], vehicleId: string | null, at: number): Expense[] {
  const changes = eventChanges(writes, at);
  return entriesFor(writes, at, vehicleId).flatMap((entry) => {
    if (entry.event.local.error || changes.deleted.has(entry.event.id)) return [];
    const body = changes.updates.get(entry.event.id);
    const event = body ? updated(entry.event, body) : entry.event;
    const expense = body ? mirrorOf(event, entry.write.id) : entry.expense;
    return expense ? [expense] : [];
  });
}

/** Expenses filed against entries changed here: a deleted entry's cost leaves with it. */
function patchExpenses(rows: readonly Expense[], writes: readonly Write[], at: number): Expense[] {
  const changes = eventChanges(writes, at);
  if (!hasEventChanges(changes)) return [...rows];
  return rows.flatMap((row) => {
    if (!row.eventId) return [row];
    if (changes.deleted.has(row.eventId)) return [];
    const body = changes.updates.get(row.eventId);
    if (!body) return [row];
    if (body.costAmountMinor === null) return [];
    return [
      {
        ...row,
        ...(body.title !== undefined ? { description: body.title } : {}),
        ...(body.occurredAt !== undefined ? { occurredAt: body.occurredAt } : {}),
        ...(body.odometer !== undefined ? { odometer: body.odometer } : {}),
        ...(body.costAmountMinor !== undefined
          ? {
              amount: {
                amountMinor: body.costAmountMinor,
                currency: body.costCurrency ?? row.amount.currency,
              },
            }
          : {}),
      },
    ];
  });
}

const hasMoneyWrites = (writes: readonly Write[], at: number) =>
  writes.some(
    (write) =>
      shows(write, at) &&
      (write.kind === 'event' ||
        write.kind === 'maintenance' ||
        write.kind === 'maintenance-log' ||
        write.kind === 'event-update' ||
        write.kind === 'event-delete'),
  );

/** A vehicle's expenses since `from` (all of them without it), newest first. */
export function overlayLedger(
  rows: readonly Expense[],
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  from?: string,
): readonly Expense[] {
  if (!hasMoneyWrites(writes, at)) return rows;
  const known = new Set(rows.map((row) => row.eventId).filter(Boolean));
  const since = from ? Date.parse(from) : -Infinity;
  const added = localExpenses(writes, vehicleId, at).filter(
    (row) => !known.has(row.eventId) && Date.parse(row.occurredAt) >= since,
  );
  return [...added, ...patchExpenses(rows, writes, at)].sort(newestFirst((row) => row.occurredAt));
}

/** Odometer readings since `from`, with the queued entries' readings among them. */
export function overlayReadings(
  rows: readonly { occurredAt: string; odometer: number | null }[],
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  from?: string,
): readonly { occurredAt: string; odometer: number | null }[] {
  const since = from ? Date.parse(from) : -Infinity;
  const added = entriesFor(writes, at, vehicleId).flatMap(({ event }) =>
    event.local.error || event.odometer === null || Date.parse(event.occurredAt) < since
      ? []
      : [{ occurredAt: event.occurredAt, odometer: event.odometer }],
  );
  if (added.length === 0) return rows;
  return [...added, ...rows].sort(newestFirst((row) => row.occurredAt));
}

const monthOf = (at: string) => at.slice(0, 7);
const dayOf = (at: string) => new Date(at).toISOString().slice(0, 10);

/* ——— Derived reports ——— */

const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * A vehicle's trends with this phone's fills and costs in them.
 *
 * Economy: the fills in the widest ledger this phone holds, with the queued ones among them,
 * measured by the API's own `usageSeries` and rounded as the API rounds — and only the points past
 * the server's last one added, so the server's history stays its answer. Ownership: each queued
 * cost added to its month and every month after it, in the report's currency.
 *
 * ponytail: extends, never rewrites — a fill or cost edited or deleted here moves the chart once
 * it syncs. A ledger window that starts after a fill's previous reading draws no point for it.
 */
export function overlayTrends(
  trends: CostTrends,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  context: OverlayContext = {},
): CostTrends {
  if (!hasMoneyWrites(writes, at)) return trends;
  let changed = false;

  let efficiency = trends.efficiency;
  const ledger = context.ledger?.(vehicleId);
  if (ledger) {
    const fills = overlayLedger(ledger.rows, writes, vehicleId, ledger.at).flatMap((row) =>
      (row.category === 'FUEL' || row.category === 'CHARGING') && row.quantity !== null
        ? [{ ...row, occurredAt: new Date(row.occurredAt) }]
        : [],
    );
    efficiency = [...trends.efficiency];
    for (const series of usageSeries(fills, trends.distanceUnit)) {
      const index = efficiency.findIndex(
        (known) => known.unit === series.unit && known.fuelType === series.fuelType,
      );
      const last = index < 0 ? '' : (efficiency[index]!.points.at(-1)?.occurredAt ?? '');
      const fresh = series.points
        .filter((point) => point.occurredAt > last)
        .map((point) => ({
          ...point,
          distanceCovered: round(point.distanceCovered, 0),
          quantity: round(point.quantity, 2),
          per100Km: round(point.per100Km, 2),
          distancePerUnit: round(point.distancePerUnit, 2),
        }));
      if (fresh.length === 0) continue;
      changed = true;
      efficiency[index < 0 ? efficiency.length : index] =
        index < 0
          ? { fuelType: series.fuelType, unit: series.unit, points: fresh }
          : { ...efficiency[index]!, points: [...efficiency[index]!.points, ...fresh] };
    }
  }

  let ownership = trends.ownership;
  const costs = localExpenses(writes, vehicleId, at).filter(
    (row) => row.amount.currency === trends.currency,
  );
  if (costs.length > 0 && ownership.length > 0) {
    changed = true;
    ownership = trends.ownership.map((row) => {
      const spent = costs
        .filter((cost) => monthOf(cost.occurredAt) === row.month)
        .reduce((total, cost) => total + cost.amount.amountMinor, 0);
      const before = costs
        .filter((cost) => monthOf(cost.occurredAt) <= row.month)
        .reduce((total, cost) => total + cost.amount.amountMinor, 0);
      return {
        ...row,
        spentMinor: row.spentMinor + spent,
        cumulativeMinor: row.cumulativeMinor + before,
      };
    });
  }

  let distance = trends.distancePerYear;
  const readings = context.readings?.(vehicleId);
  if (readings) {
    /*
     * The queued readings' share, exactly: the same window measured with them and without, the
     * difference added to the server's years. A gap whose earlier reading is outside the window
     * adds nothing — the server's figure stands until it syncs.
     */
    const unit = trends.distanceUnit;
    const asReadings = (rows: readonly { occurredAt: string; odometer: number | null }[]) =>
      rows.flatMap((row) =>
        row.odometer === null
          ? []
          : [{ occurredAt: new Date(row.occurredAt), odometer: row.odometer, odometerUnit: null }],
      );
    const without = distancePerYear(asReadings(readings.rows), unit);
    const withQueued = distancePerYear(
      asReadings(overlayReadings(readings.rows, writes, vehicleId, readings.at)),
      unit,
    );
    const years = new Map(trends.distancePerYear.map((row) => [row.year, row.distance]));
    let moved = false;
    for (const row of withQueued) {
      const before = without.find((other) => other.year === row.year)?.distance ?? 0;
      if (row.distance === before) continue;
      moved = true;
      years.set(row.year, (years.get(row.year) ?? 0) + row.distance - before);
    }
    if (moved) {
      changed = true;
      distance = [...years]
        .filter(([, value]) => value > 0)
        .sort(([a], [b]) => a - b)
        .map(([year, value]) => ({ year, distance: value, distanceUnit: unit }));
    }
  }

  return changed ? { ...trends, efficiency, ownership, distancePerYear: distance } : trends;
}

/**
 * The value summary with a purchase price changed here: what it cost, and the change since, worked
 * out as the server works it — only between figures in one currency.
 */
export function overlayValuations(
  summary: ValuationSummary,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
  context: OverlayContext = {},
): ValuationSummary {
  const edited = writes.some(
    (write) =>
      counts(write, at) &&
      write.kind === 'vehicle-update' &&
      write.vehicleId === vehicleId &&
      write.body.purchasePriceAmountMinor !== undefined,
  );
  const vehicle = edited
    ? overlayVehicle(context.vehicle?.(vehicleId), writes, vehicleId, at)
    : undefined;
  if (!vehicle) return summary;

  const purchasePrice = vehicle.purchasePrice;
  const value = summary.currentValue;
  const change =
    value && purchasePrice && value.currency === purchasePrice.currency
      ? value.amountMinor - purchasePrice.amountMinor
      : null;
  return {
    ...summary,
    purchasePrice,
    changeSincePurchase:
      change === null || !purchasePrice
        ? null
        : { amountMinor: change, currency: purchasePrice.currency },
    changePercent:
      change === null || !purchasePrice || purchasePrice.amountMinor === 0
        ? null
        : Math.round((change / purchasePrice.amountMinor) * 1000) / 10,
  };
}

/** Today on this phone's calendar, as `YYYY-MM-DD`: an expiry or a task's due date is a day. */
const localDay = (now: Date) =>
  new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * Health with its Maintenance and Tasks parts re-scored as this phone has them. The server scores
 * those two from exactly the vehicle's active schedules (their status) and open tasks — the
 * logbook's planned list — so the planned list as overlaid here (a service done, a reading that
 * makes one due, a task closed) gives the server's own answer through the same `computeHealth`.
 * Documents and Condition stay as the server scored them.
 */
export function overlayHealth(
  health: VehicleHealth,
  writes: readonly Write[],
  vehicleId: string,
  context: OverlayContext = {},
): VehicleHealth {
  const cached = context.activity?.(vehicleId);
  if (!cached) return health;
  const planned = overlayPlanned(cached.data.planned, writes, vehicleId, cached.at, context);
  if (planned === cached.data.planned) return health;

  const local = computeHealth({
    plans: planned.flatMap((item) =>
      item.kind === 'SCHEDULE'
        ? [{ title: item.schedule.title, status: item.schedule.status }]
        : [],
    ),
    tasks: planned.flatMap((item) =>
      item.kind === 'TASK'
        ? [{ title: item.task.title, dueDate: item.task.dueDate, priority: item.task.priority }]
        : [],
    ),
    documents: [],
    condition: [],
    today: localDay(context.now ?? new Date()),
  });
  const rescored = (category: string) => category === 'MAINTENANCE' || category === 'TASKS';
  // In the server's order: schedules, documents, condition, tasks.
  const factors = [
    ...local.factors.filter((factor) => factor.category === 'MAINTENANCE'),
    ...health.factors.filter((factor) => !rescored(factor.category)),
    ...local.factors.filter((factor) => factor.category === 'TASKS'),
  ];
  const categories = health.categories.map((category) =>
    rescored(category.category)
      ? (local.categories.find((row) => row.category === category.category) ?? category)
      : category,
  );
  return { ...health, factors, categories, ...healthTotals(categories, factors) };
}

/** Running spend by month: what Home's chart and the vehicle's bar read. Purchases stay out. */
export function overlayMonthly(
  monthly: MonthlySpend,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
): MonthlySpend {
  if (!hasMoneyWrites(writes, at)) return monthly;
  const added = localExpenses(writes, vehicleId, at).filter(
    (row) => row.category !== 'PURCHASE' && row.amount.currency === monthly.currency,
  );
  if (added.length === 0) return monthly;
  const points = monthly.points.map((point) => ({
    ...point,
    amountMinor:
      point.amountMinor +
      added
        .filter((row) => monthOf(new Date(row.occurredAt).toISOString()) === point.month)
        .reduce((sum, row) => sum + row.amount.amountMinor, 0),
  }));
  return { ...monthly, points };
}

/** Home: the month's spend, the chart, each vehicle's total and the latest entries. */
export function overlayDashboard(
  dashboard: Dashboard,
  writes: readonly Write[],
  at: number,
  context: OverlayContext = {},
): Dashboard {
  const vehiclesChanged = writes.some(
    (write) =>
      counts(write, at) && (write.kind === 'vehicle-create' || write.kind === 'vehicle-archive'),
  );
  if (!hasMoneyWrites(writes, at) && !vehiclesChanged) return dashboard;

  const now = context.now ?? new Date();
  const thisMonth = now.toISOString().slice(0, 7);
  const running = localExpenses(writes, null, at).filter((row) => row.category !== 'PURCHASE');
  const summary = { ...dashboard.summary };
  const spending = summary.spending;

  if (spending && running.length > 0) {
    const same = running.filter((row) => row.amount.currency === spending.currency);
    const days = new Map(spending.days.map((point) => [point.day, point.amountMinor]));
    const months = new Map(spending.months.map((point) => [point.month, point.amountMinor]));
    const earliestDay = spending.days[0]?.day;
    for (const row of same) {
      const day = dayOf(row.occurredAt);
      if (!earliestDay || day >= earliestDay)
        days.set(day, (days.get(day) ?? 0) + row.amount.amountMinor);
      const month = day.slice(0, 7);
      months.set(month, (months.get(month) ?? 0) + row.amount.amountMinor);
    }
    summary.spending = {
      ...spending,
      days: [...days]
        .map(([day, amountMinor]) => ({ day, amountMinor }))
        .sort((a, b) => (a.day < b.day ? -1 : 1)),
      months: [...months]
        .map(([month, amountMinor]) => ({ month, amountMinor }))
        .sort((a, b) => (a.month < b.month ? -1 : 1)),
    };
    const month = same
      .filter((row) => dayOf(row.occurredAt).slice(0, 7) === thisMonth)
      .reduce((sum, row) => sum + row.amount.amountMinor, 0);
    if (month > 0) {
      summary.spentThisMonth =
        summary.spentThisMonth && summary.spentThisMonth.currency === spending.currency
          ? { ...summary.spentThisMonth, amountMinor: summary.spentThisMonth.amountMinor + month }
          : (summary.spentThisMonth ?? { amountMinor: month, currency: spending.currency });
    }
  }

  const vehicleSpend = { ...dashboard.vehicleSpend };
  for (const row of running) {
    const spent = vehicleSpend[row.vehicleId];
    if (spent && spent.currency === row.amount.currency) {
      vehicleSpend[row.vehicleId] = {
        ...spent,
        amountMinor: spent.amountMinor + row.amount.amountMinor,
      };
    } else if (!spent) {
      vehicleSpend[row.vehicleId] = row.amount;
    }
  }

  const created = writes.filter(
    (write) => counts(write, at) && write.kind === 'vehicle-create',
  ).length;
  const archived = writes.filter(
    (write) => counts(write, at) && write.kind === 'vehicle-archive',
  ).length;
  summary.vehicles = Math.max(0, summary.vehicles + created - archived);

  const changes = eventChanges(writes, at);
  const nameOf = (vehicleId: string) => {
    const vehicle = context.vehicle?.(vehicleId);
    return vehicle
      ? vehicle.displayName
      : (dashboard.recentActivity.find((item) => item.vehicleId === vehicleId)?.vehicleName ?? '');
  };
  const recent = [
    ...entriesFor(writes, at, null)
      .filter((entry) => !entry.event.local.error && !changes.deleted.has(entry.event.id))
      .map(({ event }) => ({
        id: event.id,
        eventType: event.eventType,
        title: event.title,
        occurredAt: event.occurredAt,
        vehicleId: event.vehicleId,
        vehicleName: nameOf(event.vehicleId),
        cost: event.cost,
        route: event.route ?? null,
        trip:
          event.trip && event.odometerUnit
            ? { distance: event.trip.distance, unit: event.odometerUnit }
            : null,
      })),
    ...dashboard.recentActivity.filter((item) => !changes.deleted.has(item.id)),
  ]
    .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
    .sort(newestFirst((item) => item.occurredAt))
    .slice(0, Math.max(8, dashboard.recentActivity.length));

  return { ...dashboard, summary, vehicleSpend, recentActivity: recent };
}

/* ——— Parts ——— */

/** The lines a queued entry or part record will file, as the lines they will become. */
function queuedLines(writes: readonly Write[], vehicleId: string, at: number): LocalPart[] {
  return writes.flatMap((write) => {
    if (!shows(write, at) || !('vehicleId' in write) || write.vehicleId !== vehicleId) return [];
    if (
      write.kind !== 'event' &&
      write.kind !== 'maintenance' &&
      write.kind !== 'maintenance-log' &&
      write.kind !== 'part-record'
    ) {
      return [];
    }
    const entry =
      write.kind === 'part-record'
        ? { at: null, odometer: null, odometerUnit: null }
        : write.kind === 'event'
          ? {
              at: write.body.occurredAt,
              odometer: write.body.odometer ?? null,
              odometerUnit: write.body.odometerUnit ?? null,
            }
          : {
              at: write.body.performedAt,
              odometer: write.body.odometer ?? null,
              odometerUnit: write.body.odometerUnit ?? null,
            };
    return (write.body.parts ?? []).map((line, index): LocalPart => {
      const own = line as typeof line & {
        fittedAt?: string;
        odometer?: number;
        odometerUnit?: DistanceUnit;
      };
      return {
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
        fittedAt: own.fittedAt ?? entry.at ?? iso(write.queuedAt),
        odometer: own.odometer ?? entry.odometer,
        odometerUnit: own.odometerUnit ?? entry.odometerUnit,
        warrantyUntil: line.warrantyUntil ?? null,
        notes: null,
        createdAt: iso(write.queuedAt),
        local: true,
      };
    });
  });
}

/** A vehicle's part lines with the queued ones in place and queued edits and removals applied. */
export function overlayParts(
  parts: VehicleParts,
  writes: readonly Write[],
  vehicleId: string,
  at: number,
): VehicleParts {
  const removed = new Set<string>();
  const edits = new Map<string, Extract<Write, { kind: 'part-update' }>['body']>();
  for (const write of writes) {
    if (!counts(write, at) || !('vehicleId' in write) || write.vehicleId !== vehicleId) continue;
    if (write.kind === 'part-remove') removed.add(write.partId);
    if (write.kind === 'part-update')
      edits.set(write.partId, { ...edits.get(write.partId), ...write.body });
  }
  const queued = queuedLines(writes, vehicleId, at);
  if (queued.length === 0 && removed.size === 0 && edits.size === 0) return parts;

  const known = new Set(parts.data.map((part) => part.id));
  const fresh = queued.filter((part) => !known.has(part.id));
  const data = [...fresh, ...parts.data]
    .filter((part) => !removed.has(part.id))
    .map((part) => {
      const edit = edits.get(part.id);
      if (!edit) return part;
      const { costAmountMinor, costCurrency, ...fields } = edit as typeof edit & {
        costAmountMinor?: number | null;
        costCurrency?: string;
      };
      const next = { ...part } as LocalPart & Record<string, unknown>;
      for (const [key, value] of Object.entries(fields)) if (value !== undefined) next[key] = value;
      if (costAmountMinor !== undefined)
        next.cost = money(costAmountMinor, costCurrency ?? part.cost?.currency);
      return next as LocalPart;
    })
    .sort(
      (a, b) =>
        Date.parse(b.fittedAt ?? b.createdAt) - Date.parse(a.fittedAt ?? a.createdAt) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
  return { ...parts, data };
}

/* ——— Account, garages, notices ——— */

export function overlayProfile(me: UserProfile, writes: readonly Write[], at: number): UserProfile {
  let next = me;
  for (const write of writes) {
    if (counts(write, at) && write.kind === 'profile-update') next = { ...next, ...write.body };
  }
  return next;
}

export function overlayGarages(
  garages: readonly Garage[],
  writes: readonly Write[],
  at: number,
): readonly Garage[] {
  const edits = writes.filter((write) => counts(write, at) && write.kind === 'garage-update');
  if (edits.length === 0) return garages;
  return garages.map((garage) =>
    edits.reduce(
      (next, write) =>
        write.kind === 'garage-update' && write.garageId === garage.id
          ? { ...next, ...write.body }
          : next,
      garage,
    ),
  );
}

function readNotices(writes: readonly Write[], at: number): { all: boolean; ids: Set<string> } {
  const ids = new Set<string>();
  let all = false;
  for (const write of writes) {
    if (!counts(write, at) || write.kind !== 'notification-read') continue;
    if (write.notificationId === null) all = true;
    else ids.add(write.notificationId);
  }
  return { all, ids };
}

export function overlayNotifications(
  list: readonly Notification[],
  writes: readonly Write[],
  at: number,
): readonly Notification[] {
  const read = readNotices(writes, at);
  if (!read.all && read.ids.size === 0) return list;
  const stamp = iso(at || Date.now());
  return list.map((notice) =>
    notice.readAt === null && (read.all || read.ids.has(notice.id))
      ? { ...notice, readAt: stamp }
      : notice,
  );
}

export function overlayUnread(
  count: { unread: number },
  writes: readonly Write[],
  at: number,
): { unread: number } {
  const read = readNotices(writes, at);
  if (read.all) return { unread: 0 };
  if (read.ids.size === 0) return count;
  return { unread: Math.max(0, count.unread - read.ids.size) };
}

/* ——— By query ——— */

/**
 * The overlay for a query, chosen by its key (`queryKeys` in `@vehicle-os/api-client/react`), or
 * the data untouched. Returns the same object when no write applies, so memoised screens below
 * do not redraw for a write about something else.
 */
export function overlayFor(
  queryKey: readonly unknown[],
  data: unknown,
  writes: readonly Write[],
  at: number,
  context: OverlayContext = {},
): unknown {
  if (writes.length === 0) return data;
  const [root, second, section, part, fifth] = queryKey;

  if (root === 'me' && queryKey.length === 1 && data)
    return overlayProfile(data as UserProfile, writes, at);
  if (root === 'garages' && queryKey.length === 1 && data)
    return overlayGarages(data as Garage[], writes, at);
  if (root === 'dashboard' && data) return overlayDashboard(data as Dashboard, writes, at, context);
  if (root === 'notifications' && data) {
    if (second === 'unread-count') return overlayUnread(data as { unread: number }, writes, at);
    if (queryKey.length === 2 && typeof second === 'object') {
      return overlayNotifications(data as Notification[], writes, at);
    }
    return data;
  }
  if (root !== 'vehicles') return data;

  // `['vehicles', filters]`: a list.
  if (typeof second !== 'string') {
    return data
      ? overlayVehicles(
          data as Page<Vehicle>,
          writes,
          at,
          (second ?? {}) as Record<string, unknown>,
        )
      : data;
  }
  const vehicleId = second;
  if (queryKey.length === 2)
    return overlayVehicle(data as Vehicle | undefined, writes, vehicleId, at);
  if (section === 'activity' && queryKey.length === 4 && data) {
    return overlayActivity(
      data as VehicleActivity,
      writes,
      vehicleId,
      at,
      (part ?? {}) as Record<string, unknown>,
      context,
    );
  }
  if (section === 'events' && part === 'readings' && data) {
    return overlayReadings(
      data as { occurredAt: string; odometer: number | null }[],
      writes,
      vehicleId,
      at,
      fifth === 'all' ? undefined : (fifth as string),
    );
  }
  if (section === 'events' && typeof part === 'string' && queryKey.length === 4) {
    return overlayEvent(data as VehicleEvent | undefined, writes, vehicleId, part, at);
  }
  if (section === 'cost' && part === 'ledger' && data) {
    return overlayLedger(
      data as Expense[],
      writes,
      vehicleId,
      at,
      fifth === 'all' ? undefined : (fifth as string),
    );
  }
  if (section === 'cost' && part === 'monthly' && data) {
    return overlayMonthly(data as MonthlySpend, writes, vehicleId, at);
  }
  if (section === 'parts' && data) return overlayParts(data as VehicleParts, writes, vehicleId, at);
  if (section === 'cost' && part === 'trends' && data) {
    return overlayTrends(data as CostTrends, writes, vehicleId, at, context);
  }
  if (section === 'valuations' && queryKey.length === 3 && data) {
    return overlayValuations(data as ValuationSummary, writes, vehicleId, at, context);
  }
  if (section === 'health' && queryKey.length === 3 && data) {
    return overlayHealth(data as VehicleHealth, writes, vehicleId, context);
  }
  return data;
}
