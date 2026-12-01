/**
 * Generates `src/components/icons.tsx` from the Solar icon set.
 *
 * `@iconify-json/solar` is 10.5 MB across 7,759 icons — importing it at runtime, even
 * through a tree-shakeable wrapper, risks dragging the whole collection into the bundle
 * because the icon name is usually a runtime value. Inlining the handful actually used is a
 * few kilobytes and needs no client library at all.
 *
 * The package stays a devDependency; this script runs when the icon list changes:
 *
 *   pnpm --filter @vehicle-os/web icons
 *
 * Adding an icon means adding a name below and re-running it. Browse names at
 * https://icon-sets.iconify.design/solar/
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const source = resolve(here, '../node_modules/@iconify-json/solar/icons.json');
const target = resolve(here, '../src/components/icons.tsx');
/** The phone app draws the same icons from the same data, so the two never drift apart. */
const mobileTarget = resolve(here, '../../mobile/lib/icon-art.ts');

/**
 * The app's icon vocabulary, as `localName: solar-icon-name`.
 *
 * `bold-duotone` throughout: its two-tone fill reads like a backlit instrument face against
 * the dark ground, and mixing Solar's styles in one interface is the fastest way to make a
 * set of icons look like a set of accidents.
 */
const ICONS = {
  // Navigation and chrome
  garage: 'garage-bold-duotone',
  // Home on the phone's dock: tiles of mixed sizes, the dashboard it opens on.
  dashboard: 'widget-5-bold-duotone',
  vehicles: 'bus-bold-duotone',
  settings: 'settings-bold-duotone',
  bell: 'bell-bold-duotone',
  logout: 'logout-3-bold-duotone',
  sun: 'sun-2-bold-duotone',
  moon: 'moon-bold-duotone',
  search: 'magnifer-bold-duotone',
  filter: 'filter-bold-duotone',

  // Vehicle types
  car: 'bus-bold-duotone',
  motorcycle: 'scooter-bold-duotone',
  bicycle: 'bicycling-bold-duotone',
  // Solar has no boat or ship glyph; water is the closest honest stand-in.
  boat: 'water-bold-duotone',

  // The domain
  maintenance: 'toolbox-bold-duotone',
  wheel: 'wheel-bold-duotone',
  fuel: 'gas-station-bold-duotone',
  battery: 'battery-charge-bold-duotone',
  odometer: 'speedometer-max-bold-duotone',
  speedometer: 'speedometer-middle-bold-duotone',
  timeline: 'history-2-bold-duotone',
  // A vehicle's four places, on the phone's dock and the web's strip — the one exception to
  // bold-duotone here: outlined where you are not, solid where you are, the tab bar's own
  // convention. At 22px a grey duotone reads as a smudge; an outline reads as a drawing. Stats is
  // a pie with its slice lifted out — read as analytics at a glance, where bars read as a level.
  logbook: 'clipboard-list-linear',
  logbookActive: 'clipboard-list-bold',
  reminder: 'bell-linear',
  reminderActive: 'bell-bold',
  analytics: 'pie-chart-2-linear',
  analyticsActive: 'pie-chart-2-bold',
  papers: 'folder-with-files-linear',
  papersActive: 'folder-with-files-bold',
  // The vehicle's parts & fluids, the fifth place on the phone's dock.
  parts: 'wheel-linear',
  partsActive: 'wheel-bold',
  // What is due, on the phone's dock: a calendar, outlined and solid.
  due: 'calendar-linear',
  dueActive: 'calendar-bold',
  task: 'checklist-minimalistic-bold-duotone',
  document: 'document-text-bold-duotone',
  // The papers a vehicle is expected to have (Documents' key grid).
  registration: 'card-2-bold-duotone',
  insurance: 'shield-check-bold-duotone',
  inspection: 'magnifer-bold-duotone',
  warranty: 'medal-ribbon-bold-duotone',
  manual: 'book-bold-duotone',
  upload: 'upload-bold-duotone',
  gallery: 'gallery-bold-duotone',
  camera: 'camera-bold-duotone',
  money: 'wallet-money-bold-duotone',
  chart: 'chart-2-bold-duotone',
  // The report's tabs.
  pie: 'pie-chart-2-bold-duotone',
  receipt: 'bill-list-bold-duotone',
  income: 'hand-money-bold-duotone',
  route: 'routing-2-bold-duotone',

  // Status
  overdue: 'danger-triangle-bold-duotone',
  dueSoon: 'clock-circle-bold-duotone',
  ok: 'check-circle-bold-duotone',
  calendar: 'calendar-mark-bold-duotone',
  stopwatch: 'stopwatch-bold-duotone',
  info: 'info-circle-bold-duotone',

  // Actions
  add: 'add-circle-bold-duotone',
  edit: 'pen-2-bold-duotone',
  trash: 'trash-bin-trash-bold-duotone',
  archive: 'archive-bold-duotone',
  share: 'share-bold-duotone',
  star: 'star-bold-duotone',
  check: 'check-circle-bold-duotone',
  close: 'close-circle-bold-duotone',
  chevronDown: 'alt-arrow-down-bold-duotone',
  chevronRight: 'alt-arrow-right-bold-duotone',
  refresh: 'refresh-bold-duotone',
  people: 'users-group-rounded-bold-duotone',
};

/**
 * The phone's own glyphs, beyond the shared vocabulary — written to the phone's art only, so the
 * web's bundle does not carry them. Named as the app has always called them (the names are
 * Ionicons', from before the phone drew Solar): `-linear` where Ionicons drew `-outline` or a bare
 * stroke (a chevron, a tick), `-bold` where it filled. A name here wins over the shared one on the
 * phone, so `add` is a plain plus there.
 */
const MOBILE_ICONS = {
  add: 'add-linear',
  remove: 'minus-linear',
  close: 'close-linear',
  'close-circle': 'close-circle-bold',
  'close-circle-outline': 'close-circle-linear',
  checkmark: 'unread-linear',
  'checkmark-circle': 'check-circle-bold',
  'checkmark-done': 'check-read-linear',
  'checkmark-done-outline': 'check-read-linear',
  checkbox: 'check-square-bold',
  'chevron-back': 'alt-arrow-left-linear',
  'chevron-forward': 'alt-arrow-right-linear',
  'chevron-down': 'alt-arrow-down-linear',
  'chevron-up': 'alt-arrow-up-linear',
  'caret-down': 'alt-arrow-down-bold',
  'caret-up': 'alt-arrow-up-bold',
  'arrow-back': 'arrow-left-linear',
  'arrow-forward': 'arrow-right-linear',
  'arrow-up-right': 'arrow-right-up-linear',
  'arrow-up': 'arrow-up-linear',
  'arrow-down': 'arrow-down-linear',
  'arrow-undo-outline': 'undo-left-linear',
  'swap-vertical': 'transfer-vertical-linear',
  'ellipsis-horizontal': 'menu-dots-bold',
  menu: 'hamburger-menu-linear',
  'resize-outline': 'maximize-linear',
  open: 'square-top-down-linear',
  'open-outline': 'square-top-down-linear',
  'ellipse-outline': 'record-linear',
  'radio-button-on': 'record-circle-bold',
  recording: 'record-bold',

  alert: 'danger-bold',
  'alert-circle': 'danger-circle-bold',
  'alert-circle-outline': 'danger-circle-linear',
  warning: 'danger-triangle-bold',
  'information-circle-outline': 'info-circle-linear',
  'help-circle-outline': 'question-circle-linear',

  search: 'magnifer-linear',
  'search-outline': 'magnifer-linear',
  refresh: 'refresh-linear',
  'refresh-outline': 'refresh-linear',
  'sync-outline': 'restart-linear',
  repeat: 'repeat-linear',
  'repeat-outline': 'repeat-linear',
  shuffle: 'shuffle-linear',
  filter: 'filter-linear',
  'copy-outline': 'copy-linear',
  'share-outline': 'share-linear',
  'create-outline': 'pen-new-square-linear',
  pencil: 'pen-bold',
  'trash-outline': 'trash-bin-trash-linear',
  'archive-outline': 'archive-linear',
  'download-outline': 'download-minimalistic-linear',
  attach: 'paperclip-linear',
  link: 'link-linear',
  'link-outline': 'link-linear',
  send: 'plain-bold',
  'eye-outline': 'eye-linear',
  'eye-off-outline': 'eye-closed-linear',
  'log-out-outline': 'logout-2-linear',

  camera: 'camera-bold',
  'camera-outline': 'camera-linear',
  'camera-reverse-outline': 'camera-rotate-linear',
  image: 'gallery-bold',
  'image-outline': 'gallery-linear',
  images: 'gallery-wide-bold',
  'images-outline': 'gallery-wide-linear',
  library: 'library-bold',
  document: 'document-bold',
  'document-outline': 'document-linear',
  'document-text': 'document-text-bold',
  'document-text-outline': 'document-text-linear',
  'document-lock-outline': 'folder-security-linear',
  documents: 'documents-bold',
  'reader-outline': 'clipboard-text-linear',
  'folder-open-outline': 'folder-open-linear',
  'book-outline': 'book-linear',
  'id-card-outline': 'card-2-linear',
  'ribbon-outline': 'medal-ribbon-linear',
  'barcode-outline': 'barcode-linear',
  'code-slash-outline': 'code-linear',
  'text-outline': 'text-linear',
  'layers-outline': 'layers-linear',
  'grid-outline': 'widget-linear',
  'cube-outline': 'box-linear',

  'calendar-outline': 'calendar-linear',
  'calendar-clear-outline': 'calendar-linear',
  today: 'calendar-date-bold',
  'time-outline': 'clock-circle-linear',
  'alarm-outline': 'alarm-linear',
  notifications: 'bell-bold',
  'notifications-outline': 'bell-linear',
  'mail-outline': 'letter-linear',
  'mail-open-outline': 'letter-opened-linear',
  'mail-unread-outline': 'letter-unread-linear',

  'cash-outline': 'banknote-linear',
  cash: 'banknote-bold',
  card: 'card-bold',
  'card-outline': 'card-linear',
  'wallet-outline': 'wallet-linear',
  'pricetag-outline': 'tag-linear',
  receipt: 'bill-list-bold',
  'receipt-outline': 'bill-list-linear',
  'briefcase-outline': 'case-linear',
  'diamond-outline': 'crown-linear',

  location: 'map-point-bold',
  'location-outline': 'map-point-linear',
  'locate-outline': 'gps-linear',
  navigate: 'streets-navigation-bold',
  'navigate-outline': 'streets-navigation-linear',
  map: 'map-bold',
  'map-outline': 'map-linear',
  'globe-outline': 'global-linear',
  flag: 'flag-bold',
  'flag-outline': 'flag-linear',
  home: 'home-bold',
  'home-outline': 'home-linear',
  'git-branch-outline': 'branching-paths-up-linear',

  // Solar draws no car; the shared set's stand-in is the bus, and so it is here.
  'car-outline': 'bus-linear',
  'car-sport': 'bus-bold',
  'car-sport-outline': 'bus-linear',
  'bus-outline': 'bus-linear',
  'bicycle-outline': 'bicycling-linear',
  'boat-outline': 'water-linear',
  speedometer: 'speedometer-middle-bold',
  'speedometer-outline': 'speedometer-middle-linear',
  'water-outline': 'waterdrop-linear',
  flash: 'bolt-bold',
  'flash-outline': 'bolt-linear',
  flame: 'flame-bold',
  'flame-outline': 'flame-linear',
  leaf: 'leaf-bold',
  'leaf-outline': 'leaf-linear',
  'battery-charging-outline': 'battery-charge-linear',
  'battery-full-outline': 'battery-full-linear',
  'beaker-outline': 'test-tube-linear',
  'construct-outline': 'toolbox-linear',
  'hammer-outline': 'sledgehammer-linear',
  'cog-outline': 'settings-linear',
  settings: 'settings-bold',
  'settings-outline': 'settings-linear',
  'color-palette-outline': 'palette-linear',
  'color-wand-outline': 'magic-stick-3-linear',
  'contrast-outline': 'sun-2-linear',
  'disc-outline': 'record-circle-linear',
  sparkles: 'stars-bold',
  'sparkles-outline': 'stars-linear',
  heart: 'heart-bold',
  'heart-outline': 'heart-linear',

  key: 'key-bold',
  'key-outline': 'key-linear',
  'lock-closed': 'lock-bold',
  'lock-closed-outline': 'lock-linear',
  'shield-checkmark': 'shield-check-bold',
  'shield-checkmark-outline': 'shield-check-linear',
  person: 'user-bold',
  'person-add': 'user-plus-bold',
  'person-remove-outline': 'user-minus-linear',
  people: 'users-group-rounded-bold',
  'people-outline': 'users-group-rounded-linear',

  'phone-portrait-outline': 'smartphone-linear',
  'server-outline': 'server-linear',
  cellular: 'graph-up-linear',
  wifi: 'wi-fi-router-bold',
  'wifi-outline': 'wi-fi-router-linear',
  'cloud-done': 'cloud-check-bold',
  'cloud-done-outline': 'cloud-check-linear',
  'cloud-download-outline': 'cloud-download-linear',
  'cloud-offline-outline': 'cloud-cross-linear',
  'cloud-upload': 'cloud-upload-bold',
  'cloud-upload-outline': 'cloud-upload-linear',

  // A part's own drawing (components/parts-kit), in its group's colour on a tile washed in it.
  'part-oil': 'waterdrops-bold-duotone',
  'part-filter': 'filter-bold-duotone',
  'part-air': 'wind-bold-duotone',
  'part-fuel': 'gas-station-bold-duotone',
  'part-spark': 'bolt-bold-duotone',
  'part-belt': 'restart-bold-duotone',
  'part-coolant': 'thermometer-bold-duotone',
  'part-gearbox': 'transmission-bold-duotone',
  'part-chain': 'link-bold-duotone',
  'part-sprocket': 'settings-bold-duotone',
  'part-pads': 'stop-circle-bold-duotone',
  'part-disc': 'record-circle-bold-duotone',
  'part-fluid': 'waterdrop-bold-duotone',
  'part-tyre': 'wheel-bold-duotone',
  'part-battery': 'car-battery-bold-duotone',
  'part-wiper': 'cloud-rain-bold-duotone',
  'part-anode': 'shield-bold-duotone',
  'part-impeller': 'wind-bold-duotone',
  'part-other': 'toolbox-bold-duotone',
};

/** Marks Solar does not draw — a brand's own — as `{ viewBox, body }`, in `currentColor`. */
const MOBILE_CUSTOM = {
  // Google's G, one colour (Simple Icons, CC0).
  'logo-google': {
    viewBox: '0 0 24 24',
    body: "<path fill='currentColor' d='M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z'/>",
  },
};

const collection = JSON.parse(readFileSync(source, 'utf8'));
/** An icon's drawing, through an alias (a renamed icon) to the one it now is. */
const art = (name) =>
  collection.icons[name] ?? collection.icons[collection.aliases?.[name]?.parent];

const missing = Object.entries({ ...ICONS, ...MOBILE_ICONS }).filter(([, name]) => !art(name));
if (missing.length > 0) {
  console.error('Icons not found in the Solar set:');
  for (const [key, name] of missing) console.error(`  ${key} -> ${name}`);
  process.exit(1);
}

const line = (key, viewBox, body) =>
  `  ${/^[A-Za-z_$][\w$]*$/.test(key) ? key : `'${key}'`}: { viewBox: '${viewBox}', body: "${body.replaceAll('"', "'")}" },`;
const toEntries = (icons) =>
  Object.entries(icons)
    .map(([key, name]) => {
      const icon = art(name);
      // Most Solar icons use the collection default 24x24, but a few carry their own box.
      // Reading it per icon avoids a silently cropped or floating glyph.
      const width = icon.width ?? collection.width ?? 24;
      const height = icon.height ?? collection.height ?? 24;
      const left = icon.left ?? 0;
      const top = icon.top ?? 0;
      return line(key, `${left} ${top} ${width} ${height}`, icon.body);
    })
    .join('\n');
const entries = toEntries(ICONS);
const mobileEntries = [
  toEntries({ ...ICONS, ...MOBILE_ICONS }),
  ...Object.entries(MOBILE_CUSTOM).map(([key, { viewBox, body }]) => line(key, viewBox, body)),
].join('\n');

const output = `/**
 * Icon set — GENERATED, do not edit.
 *
 * Run \`pnpm --filter @vehicle-os/web icons\` after changing the list in
 * \`scripts/generate-icons.mjs\`.
 *
 * Solar bold-duotone, inlined, and the vehicle's four places also outlined. Every path is \`currentColor\`, so an icon takes the
 * colour of whatever it sits in and needs no per-variant styling.
 */

export interface IconProps {
  name: IconName;
  /** Rendered size in pixels. */
  size?: number;
  className?: string;
  /**
   * Announce the icon when it carries meaning of its own. Omit it for decoration beside a
   * label — a screen reader reading "wrench Maintenance" is worse than reading "Maintenance".
   */
  title?: string;
}

const ICONS = {
${entries}
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, className, title }: IconProps) {
  const icon = ICONS[name];

  return (
    <svg
      viewBox={icon.viewBox}
      width={size}
      height={size}
      className={className}
      // Decorative unless given a title: without this every icon beside a label is read
      // aloud twice.
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      // Stops the glyph being squashed when it lands in a flex row next to long text.
      style={{ flexShrink: 0 }}
      dangerouslySetInnerHTML={{ __html: icon.body }}
    />
  );
}

export const ICON_NAMES = Object.keys(ICONS) as IconName[];
`;

const mobileOutput = `/**
 * Icon artwork — GENERATED by \`apps/web/scripts/generate-icons.mjs\`, do not edit.
 *
 * Solar bold-duotone, the web's own set (the vehicle's four places also outlined): every path is \`currentColor\`, so an icon takes
 * the colour it is drawn in, and the half-strength layer gives each its two tones.
 */

export const ICON_ART = {
${mobileEntries}
} as const;

export type IconName = keyof typeof ICON_ART;
`;

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, output, 'utf8');
writeFileSync(mobileTarget, mobileOutput, 'utf8');
console.log(
  `Wrote ${Object.keys(ICONS).length} icons to ${target} and ${Object.keys({ ...ICONS, ...MOBILE_ICONS, ...MOBILE_CUSTOM }).length} to ${mobileTarget}`,
);
