import type { AiProposal, Garage, Vehicle } from '@vehicle-os/contracts';
import {
  EVENT_TYPES,
  TRIP_PURPOSES,
  VEHICLE_TYPES,
  type EventType,
  type TripPurpose,
} from '@vehicle-os/domain';
import { localDay, stampForDay } from '@vehicle-os/ui';
import { newId } from '@vehicle-os/utils';
import { api } from '@/lib/api';
import { humanise, toMinorUnits } from '@/lib/format';
import { deleteEvent, enqueue, flush } from '@/lib/offline';

/*
 * A co-driver's proposal, approved, made real (user, 2026-12-01: "crud chatting"). The model only
 * ever proposes; the server has already checked every id in it against the caller's garages, and
 * the endpoint each write reaches validates again. Writes the phone can queue go through the
 * offline queue, as the forms' do, so an approval in a basement still lands; the rest (an entry's
 * edit or delete, a garage made or removed) need the network and say so by failing.
 */

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;
const int = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
const num = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const kindOf = (value: unknown): EventType | undefined =>
  EVENT_TYPES.find((kind) => kind === value);
const purposeOf = (value: unknown): TripPurpose | undefined =>
  TRIP_PURPOSES.find((purpose) => purpose === value);

/** What the card settled for the proposal: the vehicle and garage it is for, when it needs one. */
export interface ProposalTarget {
  readonly vehicle: Vehicle | null;
  readonly garage: Garage | null;
  /** The money the vehicle (or garage) is kept in, for an amount said without one. */
  readonly currency: string;
}

/** Which of the two a proposal needs chosen before it can be approved. */
export function needs(proposal: AiProposal): 'vehicle' | 'garage' | null {
  switch (proposal.action) {
    case 'log_entry':
    case 'edit_entry':
    case 'delete_entry':
    case 'edit_vehicle':
    case 'archive_vehicle':
      return 'vehicle';
    case 'plan':
      return null; // A one-off can be for the garage as a whole.
    case 'add_vehicle':
    case 'edit_garage':
    case 'delete_garage':
      return 'garage';
    default:
      return null;
  }
}

/** Makes the change; resolves to one sentence for the chat, or throws the refusal. */
export async function applyProposal(proposal: AiProposal, target: ProposalTarget): Promise<string> {
  const { vehicle, garage } = target;
  const f = proposal.fields;
  const outcome = await write();
  void flush();
  return outcome;

  async function write(): Promise<string> {
    switch (proposal.action) {
      case 'log_entry': {
        if (!vehicle) throw new Error('Choose the vehicle first.');
        const kind = kindOf(f.kind) ?? 'NOTE';
        const currency = text(f.currency) ?? target.currency;
        const amount = num(f.amount);
        const odometer = int(f.odometer);
        const reading =
          odometer !== undefined ? { odometer, odometerUnit: vehicle.odometerUnit } : {};
        const from = text(f.trip_from);
        const to = text(f.trip_to);
        const title =
          text(f.title) ?? (kind === 'TRIP' && from && to ? `${from} → ${to}` : humanise(kind));
        const when = stampForDay(text(f.date) ?? localDay());
        const quantity = num(f.quantity);
        const note = [
          quantity
            ? `${quantity} ${text(f.quantity_unit) === 'KWH' ? 'kWh' : (text(f.quantity_unit) ?? 'L')}`
            : null,
          text(f.notes),
        ]
          .filter(Boolean)
          .join('\n');
        const place = text(f.place);
        if (kind === 'MAINTENANCE') {
          await enqueue({
            kind: 'maintenance-log',
            vehicleId: vehicle.id,
            body: {
              id: newId(),
              title,
              performedAt: when,
              ...(note ? { workPerformed: note } : {}),
              ...(place ? { provider: place } : {}),
              ...reading,
              ...(amount !== undefined
                ? { laborCostAmountMinor: toMinorUnits(amount, currency), costCurrency: currency }
                : {}),
            },
          });
        } else {
          const purpose = purposeOf(f.trip_purpose);
          const distance = int(f.trip_distance);
          await enqueue({
            kind: 'event',
            vehicleId: vehicle.id,
            body: {
              id: newId(),
              eventType: kind,
              title,
              occurredAt: when,
              ...(note ? { description: note } : {}),
              ...(place ? { provider: place } : {}),
              ...reading,
              ...(amount !== undefined
                ? { costAmountMinor: toMinorUnits(amount, currency), costCurrency: currency }
                : {}),
              ...(kind === 'TRIP' && purpose && distance
                ? {
                    ...(odometer === undefined ? { odometerUnit: vehicle.odometerUnit } : {}),
                    trip: { purpose, distance },
                  }
                : {}),
            },
          });
        }
        return `Added to the ${vehicle.displayName}’s activity.`;
      }

      case 'edit_entry': {
        if (!vehicle) throw new Error('Choose the vehicle first.');
        const entryId = text(f.entry_id);
        if (!entryId) throw new Error('GarajjAI did not say which entry.');
        const currency = text(f.currency) ?? target.currency;
        const amount = num(f.amount);
        const odometer = int(f.odometer);
        const kind = kindOf(f.kind);
        const date = text(f.date);
        await enqueue({
          kind: 'event-update',
          vehicleId: vehicle.id,
          eventId: entryId,
          body: {
            ...(kind ? { eventType: kind } : {}),
            ...(text(f.title) ? { title: text(f.title) } : {}),
            ...(date ? { occurredAt: stampForDay(date) } : {}),
            ...(odometer !== undefined ? { odometer, odometerUnit: vehicle.odometerUnit } : {}),
            ...(amount !== undefined
              ? { costAmountMinor: toMinorUnits(amount, currency), costCurrency: currency }
              : {}),
            ...(text(f.place) ? { provider: text(f.place) } : {}),
            ...(text(f.notes) ? { description: text(f.notes) } : {}),
          },
        });
        void flush();
        return `Updated the entry on the ${vehicle.displayName}.`;
      }

      case 'delete_entry': {
        if (!vehicle) throw new Error('Choose the vehicle first.');
        const entryId = text(f.entry_id);
        if (!entryId) throw new Error('GarajjAI did not say which entry.');
        await deleteEvent(vehicle.id, entryId);
        void flush();
        return `Deleted the entry from the ${vehicle.displayName}.`;
      }

      case 'plan': {
        const title = text(f.title) ?? 'Reminder';
        const months = int(f.every_months);
        const distance = int(f.every_distance);
        if ((months || distance) && vehicle) {
          await enqueue({
            kind: 'plan-create',
            vehicleId: vehicle.id,
            body: {
              id: newId(),
              title,
              ...(months ? { intervalMonths: months } : {}),
              ...(distance
                ? { intervalDistance: distance, intervalDistanceUnit: vehicle.odometerUnit }
                : {}),
            },
          });
          return `${title} repeats on the ${vehicle.displayName}.`;
        }
        const garageId = vehicle?.garageId ?? garage?.id;
        if (!garageId) throw new Error('Choose a garage first.');
        const due = text(f.due_date);
        await enqueue({
          kind: 'task-create',
          vehicleId: vehicle?.id ?? null,
          body: {
            id: newId(),
            title,
            garageId,
            ...(vehicle ? { vehicleId: vehicle.id } : {}),
            ...(due ? { dueDate: due } : {}),
          },
        });
        return `Reminder set: ${title}.`;
      }

      case 'add_vehicle': {
        if (!garage) throw new Error('Choose a garage first.');
        const price = num(f.purchase_price);
        const priceCurrency = text(f.purchase_currency) ?? garage.defaultCurrency;
        const said = text(f.odometer_unit);
        const unit: 'KM' | 'MI' | undefined = said === 'MI' || said === 'KM' ? said : undefined;
        const odometer = int(f.odometer);
        const body = {
          id: newId(),
          garageId: garage.id,
          vehicleType: VEHICLE_TYPES.find((type) => type === f.vehicle_type) ?? 'CAR',
          ...pick({
            make: text(f.make),
            model: text(f.model),
            variant: text(f.variant),
            year: int(f.year),
            nickname: text(f.nickname),
            color: text(f.color),
            registrationIdentifier: text(f.registration),
            purchaseDate: text(f.purchase_date),
            currentOdometer: odometer,
            odometerUnit: unit,
          }),
          ...(price !== undefined
            ? {
                purchasePriceAmountMinor: toMinorUnits(price, priceCurrency),
                purchasePriceCurrency: priceCurrency,
              }
            : {}),
        };
        await enqueue({ kind: 'vehicle-create', body });
        return `Added to ${garage.name}.`;
      }

      case 'edit_vehicle': {
        if (!vehicle) throw new Error('Choose the vehicle first.');
        const price = num(f.purchase_price);
        const priceCurrency = text(f.purchase_currency) ?? target.currency;
        const unit = text(f.odometer_unit);
        await enqueue({
          kind: 'vehicle-update',
          vehicleId: vehicle.id,
          body: {
            ...pick({
              make: text(f.make),
              model: text(f.model),
              variant: text(f.variant),
              year: int(f.year),
              nickname: text(f.nickname),
              color: text(f.color),
              registrationIdentifier: text(f.registration),
              purchaseDate: text(f.purchase_date),
              currentOdometer: int(f.odometer),
              odometerUnit: unit === 'MI' || unit === 'KM' ? unit : undefined,
            }),
            ...(price !== undefined
              ? {
                  purchasePriceAmountMinor: toMinorUnits(price, priceCurrency),
                  purchasePriceCurrency: priceCurrency,
                }
              : {}),
          },
        });
        return `Updated the ${vehicle.displayName}.`;
      }

      case 'archive_vehicle': {
        if (!vehicle) throw new Error('Choose the vehicle first.');
        await enqueue({ kind: 'vehicle-archive', vehicleId: vehicle.id });
        return `Removed the ${vehicle.displayName}.`;
      }

      case 'add_garage': {
        const name = text(f.name);
        if (!name) throw new Error('GarajjAI did not give the garage a name.');
        await api.garages.create({
          name,
          ...pick({ description: text(f.description), defaultCurrency: text(f.currency) }),
        });
        return `Made the garage ${name}.`;
      }

      case 'edit_garage': {
        if (!garage) throw new Error('Choose the garage first.');
        await enqueue({
          kind: 'garage-update',
          garageId: garage.id,
          body: pick({
            name: text(f.name),
            description: text(f.description),
            defaultCurrency: text(f.currency),
          }),
        });
        return `Updated ${text(f.name) ?? garage.name}.`;
      }

      case 'delete_garage': {
        if (!garage) throw new Error('Choose the garage first.');
        await api.garages.remove(garage.id);
        return `Deleted ${garage.name}.`;
      }
    }
  }
}

/** The keys with a value: the API refuses an `undefined` it was not expecting as a change. */
function pick<T extends Record<string, unknown>>(values: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
