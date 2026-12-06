import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { activityQuery, documentsQuery } from '@vehicle-os/api-client/react';
import type { ActivityMode, QuickAction } from '@/components/add-activity';
import { AddSheet } from '@/components/add-sheet';
import { Dock, type DockAction, type DockItem } from '@/components/dock';
import { pressingPapers } from '@/components/vehicle-documents';
import { useAddRequests, type AddRequest } from '@/lib/add-request';
import { api } from '@/lib/api';
import { eventEmoji } from '@/lib/emoji';
import { pickPhoto, type PickedFile } from '@/lib/file-picker';
import { useLocalQuery } from '@/lib/local-query';

export type VehicleTab = 'activity' | 'planned' | 'parts' | 'statistics' | 'documents';

/**
 * The vehicle's sections, named as the web's strip names them — Logs, Reminders, Stats, Docs — in
 * the order a thumb wants them, with the phone's Parts beside Reminders: left is what the vehicle
 * is doing — the record behind it, the jobs in front of it, what is fitted in it. Right is what
 * that adds up to and the paperwork proving it.
 */
const TABS = [
  // The web's strip wears the same four icons.
  { key: 'activity', label: 'Logs', icon: 'logbook', activeIcon: 'logbookActive' },
  // "Due", on a calendar: short enough for its slot, and what the section answers.
  { key: 'planned', label: 'Due', icon: 'due', activeIcon: 'dueActive' },
  { key: 'parts', label: 'Parts', icon: 'parts', activeIcon: 'partsActive' },
  { key: 'statistics', label: 'Stats', icon: 'analytics', activeIcon: 'analyticsActive' },
  { key: 'documents', label: 'Docs', icon: 'papers', activeIcon: 'papersActive' },
] as const satisfies readonly (DockItem & { key: VehicleTab })[];

/**
 * The vehicle's own dock.
 *
 * The sections used to be a segmented strip stuck under the hero — a second row of navigation
 * competing with the app's dock at the bottom of every other screen, in a different shape, in a
 * different place, reachable only by scrolling back up to it. Here the vehicle borrows the
 * pattern the rest of the app already uses: a dock at the thumb, a pill that slides to where you
 * are, and + as the one solid ink shape, because recording something is the action and not a
 * place.
 *
 * Its + is bound to this vehicle. The app's + has to ask which vehicle first; standing inside
 * one, that question is already answered, so the sheet opens straight onto what to add. Holding
 * it goes to the camera, exactly as it does on the app's dock — one gesture, learned once.
 */
export function VehicleDock({
  vehicleId,
  vehicleName,
  quickRequest,
  onQuickHandled,
  value,
  onChange,
}: {
  vehicleId: string;
  vehicleName: string | undefined;
  /** Set by the hero's odometer press, to open the sheet straight on that form. */
  quickRequest?: QuickAction | null;
  onQuickHandled?: () => void;
  value: VehicleTab;
  onChange: (value: VehicleTab) => void;
}) {
  const [sheet, setSheet] = useState<{
    file: PickedFile | null;
    quick: QuickAction | null;
    mode?: ActivityMode;
    request?: AddRequest;
    receipt?: PickedFile;
  } | null>(null);

  /*
   * Where the dock says you are. It moves the moment a place is pressed, so the wash, the label and
   * the icon's pop run while the section is still being built behind it; when the screen moves on
   * its own (the hero's shortcuts), it follows `value`.
   */
  const [shown, setShown] = useState(value);
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    setShown(value);
  }

  /*
   * A press on the hero's odometer opens this sheet on that form. Adjusted during render rather
   * than in an effect, so the sheet is open in the same paint as the press.
   */
  // A reminder's Log, an empty list's "add": the drawer opens on its form for this vehicle.
  useAddRequests((request) =>
    setSheet({ file: null, quick: null, request: { vehicleId, ...request } }),
  );

  const [seenRequest, setSeenRequest] = useState(quickRequest ?? null);
  if ((quickRequest ?? null) !== seenRequest) {
    setSeenRequest(quickRequest ?? null);
    if (quickRequest) setSheet({ file: null, quick: quickRequest });
  }

  // Both sections fetch their own data; these reads come from the same cache entries.
  const activity = useLocalQuery(activityQuery(api, vehicleId));
  const documents = useQuery(documentsQuery(api, vehicleId));

  const planned = activity.data?.planned ?? [];
  const late = planned.filter(
    (item) => item.kind === 'SCHEDULE' && item.schedule.status === 'OVERDUE',
  ).length;
  const soon = planned.filter(
    (item) => item.kind === 'SCHEDULE' && item.schedule.status === 'DUE_SOON',
  ).length;

  const papers = pressingPapers(
    (documents.data?.data ?? []).filter((document) => document.uploadedAt !== null),
  );

  /*
   * What is waiting behind a section, as the web's count on its icon — so the section you are not
   * on still reports in. Statistics never has one: it reports, it does not queue work.
   */
  const counts: Record<VehicleTab, number> = {
    activity: 0,
    planned: late + soon,
    parts: 0,
    statistics: 0,
    documents: papers.expired + papers.soon,
  };

  const camera = async () => {
    try {
      const file = await pickPhoto('camera');
      if (file) setSheet({ file, quick: null });
    } catch {
      // The sheet explains a refused or missing camera; the shortcut just opens it.
      setSheet({ file: null, quick: null });
    }
  };

  // The fan's receipt (user, 2026-12-01): the camera at once, then the log reading it — no question
  // of what the photo is. A refused or missing camera opens the menu, which says why.
  const receipt = async () => {
    try {
      const file = await pickPhoto('camera');
      if (file) setSheet({ file: null, receipt: file, quick: null });
    } catch {
      setSheet({ file: null, quick: null });
    }
  };

  /*
   * Bound to this vehicle, the hand skips the question every form starts with. The pump-side three
   * and a reminder finish inside the sheet without leaving the vehicle.
   */
  const quick = (kind: QuickAction) => () => setSheet({ file: null, quick: kind });
  const actions: DockAction[] = [
    {
      key: 'fuel',
      emoji: '⛽',
      kind: 'FUEL',
      label: 'Fill-up',
      hint: 'Litres, cost, odometer',
      onPress: quick('fuel'),
    },
    // A trip in the odometer's place (user, 2026-12-01): its ends, or recorded by GPS.
    {
      key: 'trip',
      emoji: eventEmoji('TRIP'),
      kind: 'TRIP',
      label: 'Trip',
      hint: 'From, to and how far',
      onPress: () => setSheet({ file: null, quick: null, request: { vehicleId, kind: 'TRIP' } }),
    },
    {
      key: 'service',
      emoji: '🧰',
      kind: 'MAINTENANCE',
      label: 'Service done',
      hint: 'What was done, and its cost',
      onPress: quick('service'),
    },
    {
      key: 'planned',
      emoji: 'menu:reminder',
      label: 'Reminder',
      hint: 'Once, or every so often',
      onPress: () => setSheet({ file: null, quick: null, mode: 'planned' }),
    },
    {
      key: 'receipt',
      emoji: 'menu:scan',
      label: 'Photo a receipt',
      hint: 'Read into a log',
      onPress: () => void receipt(),
    },
    {
      key: 'more',
      emoji: 'menu:more',
      label: 'Everything else',
      hint: 'Expenses, documents, photos',
      onPress: () => setSheet({ file: null, quick: null }),
    },
  ];

  return (
    <Dock
      // Five sections: the full width, the key after them at the right, under the thumb.
      keyAt="end"
      items={TABS.map((tab) => ({
        ...tab,
        count: counts[tab.key],
        countTone:
          tab.key === 'planned'
            ? late > 0
              ? 'destructive'
              : 'warning'
            : papers.expired > 0
              ? 'destructive'
              : 'warning',
        a11yLabel:
          counts[tab.key] > 0 ? `${tab.label}, ${counts[tab.key]} need attention` : undefined,
      }))}
      activeKey={shown}
      onSelect={(key) => {
        setShown(key as VehicleTab);
        onChange(key as VehicleTab);
      }}
      actions={actions}
      add={{
        a11yLabel: vehicleName ? `Add to ${vehicleName}` : 'Add to this vehicle',
        open: sheet !== null,
        onPress: () => setSheet({ file: null, quick: null }),
        onLongPress: () => void camera(),
      }}
    >
      {sheet ? (
        <AddSheet
          initialFile={sheet.file}
          initialQuick={sheet.quick}
          initialMode={sheet.mode ?? null}
          initialRequest={sheet.request ?? null}
          initialReceipt={sheet.receipt ?? null}
          vehicleId={vehicleId}
          subject={vehicleName}
          onClose={() => {
            setSheet(null);
            onQuickHandled?.();
          }}
        />
      ) : null}
    </Dock>
  );
}
