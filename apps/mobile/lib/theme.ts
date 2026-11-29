import { composite, DARK_TOKENS, LIGHT_TOKENS, oklchToHex, toNativeTokens } from '@vehicle-os/ui';
import type { TextStyle, ViewStyle } from 'react-native';
import { useScheme } from './appearance';

/**
 * The phone's half of "Precision / Editorial", the web's design system.
 *
 * Every colour comes from `@vehicle-os/ui`, the same tokens `globals.css` declares (a test fails if
 * the two differ) — copper as identity, warm carbon and mineral as material, statuses spaced by hue.
 * React Native cannot use Tailwind, so the values are shared and the mechanism is not
 * (Architecture.md §65). What is added here is only what the web draws with CSS a phone lacks: the
 * resting card the web gets from `bg-card/50`, the lit rim of a dark floating surface, a scrim.
 */
const SHARED_DARK = toNativeTokens(DARK_TOKENS);
const SHARED_LIGHT = toNativeTokens(LIGHT_TOKENS);

/** A card at rest: the card at `strength` over the page (the web's `bg-card/50` by default). */
const resting = (tokens: typeof DARK_TOKENS | typeof LIGHT_TOKENS, strength = 0.5) =>
  composite(tokens.card.replace(')', ` / ${strength})`), tokens.background);

const DARK = {
  ...SHARED_DARK,
  /** A card on the page, as the landing draws one by night: the card at 88% over the page. */
  card: resting(DARK_TOKENS, 0.88),
  /** The full card: something lifted, pressed, or floating over the page. */
  cardRaised: SHARED_DARK.card,
  /** Edges, as the landing's: the warm foreground at 9%, not a cold white. */
  hairline: 'rgba(245,239,231,0.09)',
  /** The light catching the top edge of a dark floating surface. */
  rim: 'rgba(255,255,255,0.14)',
  scrim: 'rgba(0,0,0,0.52)',
  shadow: '#000000',
  /**
   * Hint text in an empty field: soft, well below the text it stands in for. Android's high-contrast
   * text setting ignores it (it redraws text solid black or white); the TextInput wrapper
   * (`font-text-input.tsx`) fades an empty field there instead.
   */
  placeholder: oklchToHex('oklch(0.52 0.012 70)'),
  dark: true,
};

export type Theme = { [K in keyof typeof DARK]: K extends 'dark' ? boolean : string };

const LIGHT: Theme = {
  ...SHARED_LIGHT,
  // The phone's page is plain white (user asked); the web keeps its warm paper. Resting cards still
  // mix against the paper, so they read as a faint warm tint on the white.
  background: '#ffffff',
  // Lighter than the web's muted (0.925), yet a step under the cards so a tile shows on one.
  muted: oklchToHex('oklch(0.945 0.008 78)'),
  // Cards are white on the white page, edged by a hairline, no shadow (user asked); stats, tiles
  // and resting surfaces keep the faint warm tint.
  card: resting(LIGHT_TOKENS),
  cardRaised: '#ffffff',
  hairline: 'rgba(40,30,20,0.09)',
  rim: 'rgba(255,255,255,0.9)',
  scrim: 'rgba(28,22,16,0.38)',
  // The web's light shadow: warm ink at low strength, never black.
  shadow: oklchToHex('oklch(0.2 0.015 65)'),
  placeholder: oklchToHex('oklch(0.73 0.012 70)'),
  dark: false,
};

export function useTheme(): Theme {
  // The person's choice from Settings, else the phone's.
  return useScheme() === 'light' ? LIGHT : DARK;
}

/** A 4pt grid — the web's Tailwind spacing, in points. */
export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Corner radii for controls, sheets and dialogs — rounder since 2026-11-28 (user: "radius app wide more"). */
export const radius = { sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 28, pill: 999 } as const;

/**
 * The house card corners (user, 2026-11-28: "uniform all corners"): one even, continuous curve (a
 * squircle on iOS). `lg` for a screen's lead card, `md` for content cards, `sm` for small ones and
 * tiles. `inset` is for what sits inside a card along its edge: its corners are the card's less the
 * inset, so the curves stay concentric.
 *
 * Containers only: cards, panels, list groups, previews. Controls (buttons, chips, inputs, keys)
 * keep their own corners, and sheets and dialogs keep theirs.
 */
// Rounder since 2026-11-28 (user: "radius app wide more"); was 18 / 14 / 10.
export const CARD = { lg: 24, md: 20, sm: 14 } as const;
export type LeafSize = keyof typeof CARD;

export function leaf(size: LeafSize = 'md', inset = 0): ViewStyle {
  return { borderRadius: Math.max(0, CARD[size] - inset), borderCurve: 'continuous' };
}

/**
 * The leaf: top-left and bottom-right swept wide, the other two tight. Only the bottom dock, Home's
 * hero dash and the vehicle hero wear it now (user, 2026-11-28); every other card is `leaf()`.
 */
export const LEAF = {
  // Softer, then rounder, since 2026-11-28 (user asked both times).
  lg: { wide: 28, tight: 16 },
  md: { wide: 22, tight: 12 },
  sm: { wide: 18, tight: 10 },
} as const;

export function petal(size: LeafSize = 'md', inset = 0): ViewStyle {
  const wide = Math.max(0, LEAF[size].wide - inset);
  const tight = Math.max(0, LEAF[size].tight - inset);
  return {
    borderTopLeftRadius: wide,
    borderTopRightRadius: tight,
    borderBottomRightRadius: wide,
    borderBottomLeftRadius: tight,
    borderCurve: 'continuous',
  };
}

/** Only a leaf's top corners, for what heads a card (a photo, a stage), its foot meeting the rest. */
/**
 * The type scale: a screen picks a role, not a number. Albert Sans, as the web sets it, at the web's
 * sizes; figures in mono (`figure`).
 */
export const typeScale = {
  /** The one huge heading on a screen. */
  hero: { fontSize: 40, lineHeight: 44, fontWeight: '700', letterSpacing: -1.6 },
  /** The greeting, the sign-in headline — the web's `text-2xl font-bold tracking-tight`. */
  display: { fontSize: 28, lineHeight: 33, fontWeight: '700', letterSpacing: -0.7 },
  /** Section titles — the web's `text-lg font-semibold tracking-tight`. */
  title: { fontSize: 18, lineHeight: 24, fontWeight: '600', letterSpacing: -0.35 },
  /** A card's name. */
  headline: { fontSize: 15, lineHeight: 20, fontWeight: '600', letterSpacing: -0.15 },
  /** Running text, the web's `text-md`. */
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  /** Buttons, chips, field labels — `text-sm font-semibold`. */
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  /** Meta lines under a row, hints — `text-xs`. */
  caption: { fontSize: 12, lineHeight: 17, fontWeight: '400' },
  /** The web's `text-label`: small, uppercase, tracked out. */
  overline: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 1.15,
    textTransform: 'uppercase',
  },
} as const satisfies Record<string, TextStyle>;

/**
 * Figures — odometers, money, counts — in mono with tabular digits, as the web sets every number:
 * a reading that changes in place does not jitter, and a column of them lines up. Cascadia Mono, the
 * file the web loads too; `Mono` is a role, resolved to the right weight's file by `fonts.tsx`.
 */
export const figure: TextStyle = {
  fontFamily: 'Mono',
  fontVariant: ['tabular-nums'],
  letterSpacing: -0.3,
};

/**
 * The web's `shadow-float`: something floating over the page — the dock, a sheet, a dialog. Cards
 * stay flat (user asked): a shadow per card is a cost on every frame of a scroll on a cheap phone.
 */
export const lift = (theme: Theme) => ({
  shadowColor: theme.shadow,
  shadowOpacity: theme.dark ? 0.5 : 0.16,
  shadowRadius: 22,
  shadowOffset: { width: 0, height: 12 },
  elevation: 12,
});

/** A surface's edge: one even hairline, as the landing draws its cards. */
export const rimmed = (theme: Theme) => ({ borderWidth: 1, borderColor: theme.hairline });

/**
 * A card on a detail page, flat: white by day; at night the resting card with a little of the page
 * through it. A hairline edges both.
 */
export const cardSurface = (theme: Theme) => ({
  backgroundColor: theme.dark ? `${theme.card}E8` : theme.cardRaised,
  borderColor: theme.hairline,
  borderWidth: 1,
});
