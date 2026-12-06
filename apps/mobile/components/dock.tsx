import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import type { EventType } from '@vehicle-os/domain';
import { composite } from '@vehicle-os/ui';
import { AddGlyph } from '@/components/add-sheet';
import { useDockStyle } from '@/lib/dock-style';
import { Glyph, Icon, type IconName } from '@/lib/instrument';
import { hasArt, KindGlyph } from '@/lib/kind-art';
import { ease, PressableScale, useReduceMotion } from '@/lib/motion';
import { lift, radius, rimmed, spacing, typeScale, useTheme, type Theme } from '@/lib/theme';
import { Key } from '@/lib/ui';

/** One place in a dock. */
export type DockItem = {
  key: string;
  label: string;
  /** From the web's own icon set, so a place wears the same glyph on both. */
  icon: IconName;
  /** Worn where you are: the solid twin of an outlined `icon`. */
  activeIcon?: IconName;
  /** A colour when something waits behind this section, nothing when it does not. */
  dot?: string | null;
  /** How many wait there — the web's count on its Reminders tab. Wins over `dot`. */
  count?: number;
  /** Red when any of them is late, amber when they are only coming. */
  countTone?: 'destructive' | 'warning';
  /** Said instead of the label, where a count belongs in it. */
  a11yLabel?: string;
};

/** One card the key deals: something to add, said as what it is. */
export type DockAction = {
  key: string;
  emoji: string;
  /** A kind whose drawing stands in for the emoji. */
  kind?: EventType;
  label: string;
  hint?: string;
  onPress: () => void;
};

/*
 * Home's slab. The bar is lower than the key is wide, and over its middle it rises into a round
 * boss that carries the key — the key grows out of the bar rather than sitting on it.
 */
/** The bar: an icon over its name. */
const BAR = 62;
/** The copper key, across. */
const KEY = 62;
/** The lip under the key's face (`Key`'s own). */
const LIP = 2;
/** The bar's material standing round the key. */
const RING = 6;
/** The boss: a circle round the key's centre, the key's radius and the ring. */
const BOSS = KEY / 2 + RING;
/** How far the boss rises above the bar's top edge. */
const RISE = 10;
/** The curve where the bar's edge turns up into the boss. */
const FILLET = 10;
/** The whole slab, boss included. */
const HEIGHT = RISE + BAR;
/** The key's centre, from the slab's top: its top a ring's width under the boss's. */
const KEY_Y = RING + KEY / 2;
/** How far either side of the key the bar's edge starts to rise. */
const REACH = filletReach();
/** Between the two halves of the places: the boss's foot, with air either side. */
const SPACE = 2 * REACH + 8;
/**
 * A place's width: with no pad at the slab's ends, its edge stands as far from a place's icon and
 * name as the bar's top and bottom do.
 */
const SLOT = 76;
/** The slab's air from the screen's sides. */
const GUTTER = spacing.md;
/** How far Home's wash stands in from its place, every side, and how wide it grows at most. */
const WASH_INSET = 5;
const WASH_MAX = 84;
/** Home's bar above the safe area: the slab and the air over it. */
const BAR_HEIGHT = spacing.sm + HEIGHT;

/*
 * The vehicle's bar (redesigned 2026-11-29: "more robust modern and creative"). One row over the
 * safe area, flush with the screen's foot and sides, its top corners rounded: plain views. The
 * places are equal slots, the active one on a rounded tile. The key is Home's — round, copper, the
 * same size — rising out of the bar at the row's right end in Home's boss (user: "keep add button
 * rounded and morphed out"), the only piece that is drawn: the boss over the bar's top edge.
 */
/** The row, above the safe area. */
const ROW = 62;
/** How far the active tile stands in from its slot, every side. */
const TILE_INSET = 0;
/** The tile's corner: rounded, never a capsule (user, 2026-11-28). */
const TILE_R = 0;
/** Air before the first place. */
const SIDE = 0;
/** On a tablet or a phone on its side, the row stops growing and sits centred. */
const MAX_ROW = 560;
/** The bar's two top corners; its foot is the screen's. */
const TOP_R = 0;
/**
 * Air after the key's room, from the row's right end: the boss's right foot (4 in from its room)
 * lands where the bar's top-right corner starts, so the edge runs straight from one into the other.
 */
const KEY_RIGHT = 0;

/** How far from the centre the bar's edge starts to turn up into the boss. */
function filletReach(): number {
  const dy = KEY_Y - (RISE - FILLET);
  return Math.sqrt((BOSS + FILLET) ** 2 - dy ** 2);
}

/**
 * The boss over a key at `cx`, from where the bar's top edge (at `RISE`) starts to turn up into it
 * to where it lands again: a fillet, the boss's arc, a fillet. A bump has no `borderRadius`.
 */
function bossArcs(cx: number): string[] {
  // Where each fillet meets the boss: along the line between their centres, the boss's radius out.
  const dy = KEY_Y - (RISE - FILLET);
  const k = BOSS / (BOSS + FILLET);
  const meetX = REACH * k;
  const meetY = KEY_Y - dy * k;
  return [
    `A ${FILLET} ${FILLET} 0 0 0 ${cx - meetX} ${meetY}`,
    `A ${BOSS} ${BOSS} 0 0 1 ${cx + meetX} ${meetY}`,
    `A ${FILLET} ${FILLET} 0 0 0 ${cx + REACH} ${RISE}`,
  ];
}

/** Home's slab outline at a width: a pill, fully round ends, the boss over the key at `cx`. */
function outline(width: number, cx: number): string {
  const t = RISE;
  const end = BAR / 2;
  return [
    `M ${end} ${t}`,
    `L ${cx - REACH} ${t}`,
    ...bossArcs(cx),
    `L ${width - end} ${t}`,
    `A ${end} ${end} 0 0 1 ${width - end} ${HEIGHT}`,
    `L ${end} ${HEIGHT}`,
    `A ${end} ${end} 0 0 1 ${end} ${t}`,
    'Z',
  ].join(' ');
}

/** `lift`, cast upward: for the flush bar, whose shadow can only show above it. */
const castAbove = (theme: Theme) => ({
  shadowColor: theme.shadow,
  shadowOpacity: theme.dark ? 0.45 : 0.08,
  shadowRadius: 16,
  shadowOffset: { width: 0, height: -4 },
  elevation: 12,
});

/**
 * What a screen under a dock leaves below its last row, so its final row is never underneath it.
 * `end` for a vehicle's bar, which is lower than Home's floating slab.
 */
/**
 * How far the dock stands off the screen's foot (user, 2026-11-29): Home's slab floats at least
 * clear of the safe area; the vehicle's row sits low, at most 8 up, into a gesture bar's or the
 * home indicator's band (inset up to ~34). Android's navigation buttons take a taller band (~48),
 * and the row would sit under Back and Home there, so a band that tall is cleared in full.
 */
const BUTTON_NAV = 40;
const dockFoot = (keyAt: 'center' | 'end', inset: number) =>
  keyAt === 'center' || inset >= BUTTON_NAV
    ? Math.max(inset, spacing.sm)
    : Math.min(inset, spacing.sm);

export function useDockSpace(at?: 'center' | 'end'): number {
  const insets = useSafeAreaInsets();
  // Home's tabs follow the bar the person chose; a vehicle's page says its own.
  const style = useDockStyle();
  const keyAt = at ?? (style === 'assistant' ? 'end' : 'center');
  const foot = dockFoot(keyAt, insets.bottom);
  // The vehicle's bar and the boss over it; Home's slab and the air over it.
  return (keyAt === 'end' ? RISE + ROW : BAR_HEIGHT) + foot + spacing.lg;
}

/**
 * The dock, the app's and a vehicle's.
 *
 * `keyAt="center"` (Home's few places) is a floating pill in the web's popover material, the
 * copper key — larger than the bar is tall — standing in a boss the bar rises into, the places
 * either side of it. `keyAt="end"` (a vehicle's five sections) is a bar flush with the screen's
 * foot: a row of equal places and, at its end, the key as a square tile.
 *
 * Every place says its name under its icon, always. Where you are sits on a copper wash, and the
 * wash *travels*: its leading edge sets off first and the trailing one follows, so it stretches
 * toward where you are going and gathers itself there. The icon you arrive at pops in, solid and
 * copper.
 *
 * The key is the web's `.key` — a lit top edge, a lip under it, a face that sinks onto the lip —
 * solid copper with a bold +. Pressed, it deals what you can add as a hand of cards above it and
 * becomes their ×. Held, it goes straight to the camera. With no `actions`, a press opens the
 * sheet directly.
 */
export function Dock({
  items,
  activeKey,
  onSelect,
  add,
  actions,
  keyAt = 'center',
  field,
  keyHidden = false,
  children,
}: {
  items: readonly DockItem[];
  activeKey: string;
  onSelect: (key: string) => void;
  add: {
    a11yLabel: string;
    /** Whether the sheet the key opens is open — the key shows × for it too. */
    open: boolean;
    onPress: () => void;
    onLongPress: () => void;
  };
  actions?: readonly DockAction[];
  /** Where the key stands: between the places, or after them at the right. */
  keyAt?: 'center' | 'end';
  /** With the key at the right: what stands in the places' room instead (Home's co-driver line). */
  field?: ReactNode;
  /** The field alone across the row, the key and its boss gone (GarajjAI's chat, open). */
  keyHidden?: boolean;
  /** The sheet the key opens: a sibling of the dock, so it covers the page rather than sits in it. */
  children?: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const { width: screenWidth } = useWindowDimensions();
  /** Home: the slab's width. The vehicle's bar: its row of places' width. */
  const [width, setWidth] = useState(0);
  const [left] = useState(() => new Animated.Value(0));
  const [right] = useState(() => new Animated.Value(0));
  const [arrive] = useState(() => new Animated.Value(1));
  const [fanned, setFanned] = useState(false);
  const placed = useRef<number | null>(null);
  const centred = keyAt === 'center';
  const bottom = dockFoot(keyAt, insets.bottom);
  // Home: the halves either side of the key, the first holding the extra place when odd.
  const split = centred ? Math.ceil(items.length / 2) : items.length;
  const halves = [items.slice(0, split), items.slice(split)] as const;
  const half = Math.max(0, (width - SPACE) / 2);
  const index = items.findIndex((item) => item.key === activeKey);
  const inset = centred ? WASH_INSET : TILE_INSET;
  /*
   * Home's pill holds a pill, concentric with its ends (31 − 5). The vehicle's tile has the house
   * control corner, but never more than half its width: each end of the wash is a cap exactly its
   * corner wide with the stretched middle between them, so a wash narrower than two caps (a very
   * narrow phone) would overlap them and poke a square corner out.
   */
  const slotFlat = width / Math.max(1, items.length);
  const washR = centred
    ? BAR / 2 - WASH_INSET
    : Math.max(0, Math.min(TILE_R, (slotFlat - TILE_INSET * 2) / 2));
  const cap = washR;

  /** The active place's wash, from the measured width rather than each place: they are equal. */
  const washAt = (at: number): [number, number] => {
    let slot: number;
    let x: number;
    if (centred) {
      const first = at < split;
      slot = half / Math.max(1, first ? halves[0].length : halves[1].length);
      x = first ? at * slot : half + SPACE + (at - split) * slot;
    } else {
      slot = slotFlat;
      x = at * slot;
    }
    const span = Math.min(slot - inset * 2, WASH_MAX);
    const l = x + (slot - span) / 2;
    return [l, l + span];
  };

  /*
   * The wash's two edges, each on its own spring: whichever edge faces the way it is going leads,
   * the other lags, so the wash stretches across and settles.
   */
  useEffect(() => {
    if (width === 0 || index < 0) return;
    const [l, r] = washAt(index);
    const from = placed.current;
    placed.current = index;
    if (reduce || from === null) {
      left.setValue(l);
      right.setValue(r);
      return;
    }
    const goingRight = index > from;
    // The UI thread's, so the wash still travels while the JS thread mounts the screen it leads to.
    // Snappy (user, 2026-11-28): the leading edge all but jumps, the trailing one close behind.
    const lead = { useNativeDriver: true, speed: 26, bounciness: 2 } as const;
    const lag = { useNativeDriver: true, speed: 12, bounciness: 3 } as const;
    const settle = Animated.parallel([
      Animated.spring(left, { toValue: l, ...(goingRight ? lag : lead) }),
      Animated.spring(right, { toValue: r, ...(goingRight ? lead : lag) }),
    ]);
    settle.start();
    return () => settle.stop();
    // `washAt` reads only the measured width, the layout and the places' count, all listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, width, centred, items.length, reduce, left, right]);

  /*
   * The wash from its two edges, in transforms only, which the native driver can move (`left` and
   * `width` are layout, and kept it on the JS thread). A view stretched by `scaleX` would stretch
   * its corners too, so each end is its own cap with its rounded corners, and only the plain middle
   * is stretched: one point wide, scaled about its centre to span from cap to cap. Made once, so a
   * re-render mid-travel does not re-attach the native nodes.
   */
  const wash = useMemo(() => {
    const mid = Animated.multiply(Animated.add(left, right), 0.5);
    return {
      start: { transform: [{ translateX: left }] },
      end: { transform: [{ translateX: Animated.subtract(right, cap) }] },
      middle: {
        transform: [
          { translateX: Animated.subtract(mid, 0.5) },
          {
            scaleX: Animated.subtract(right, left).interpolate({
              inputRange: [cap * 2, cap * 2 + 1],
              // 1pt into each cap: abutting edges, each anti-aliased, left a faint seam between them.
              outputRange: [2, 3],
              extrapolateLeft: 'clamp',
            }),
          },
        ],
      },
    };
  }, [left, right, cap]);
  // Opaque (the soft copper over the bar), so where the pieces overlap there is no seam.
  const washFill = composite(theme.primarySoft, theme.popover);
  const edge = theme.dark ? theme.rim : theme.hairline;

  const pressKey = () => {
    if (actions && actions.length > 0) setFanned(true);
    else add.onPress();
  };

  const place = (item: DockItem) => {
    const focused = item.key === activeKey;
    return (
      <PressableScale
        key={item.key}
        onPress={() => {
          if (focused) return;
          onSelect(item.key);
        }}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={item.a11yLabel ?? item.label}
        scaleTo={0.94}
        style={[styles.tab, { height: centred ? BAR : ROW }]}
      >
        <TabIcon
          item={item}
          focused={focused}
          size={centred ? 24 : 22}
          // The count's ring is what it stands on: the wash where you are, the bar elsewhere.
          ring={focused ? washFill : theme.popover}
        />
        {/* No adjustsFontSizeToFit: in a fixed-height row Android shrinks it to 4pt. Fixed size. */}
        <Text
          numberOfLines={1}
          allowFontScaling={false}
          style={[
            styles.tabLabel,
            centred ? null : styles.tabLabelSmall,
            focused
              ? { color: theme.foreground, fontWeight: '700' }
              : { color: theme.mutedForeground },
          ]}
        >
          {item.label}
        </Text>
      </PressableScale>
    );
  };

  const washPieces =
    width > 0 && index >= 0 ? (
      <>
        <Animated.View
          pointerEvents="none"
          style={[
            styles.washPiece,
            { top: inset, bottom: inset, width: 1, backgroundColor: washFill },
            wash.middle,
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.washPiece,
            {
              top: inset,
              bottom: inset,
              width: cap,
              borderTopLeftRadius: washR,
              borderBottomLeftRadius: washR,
              backgroundColor: washFill,
            },
            wash.start,
          ]}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.washPiece,
            {
              top: inset,
              bottom: inset,
              width: cap,
              borderTopRightRadius: washR,
              borderBottomRightRadius: washR,
              backgroundColor: washFill,
            },
            wash.end,
          ]}
        />
      </>
    ) : null;

  const rising = {
    transform: [{ translateY: arrive.interpolate({ inputRange: [0, 1], outputRange: [80, 0] }) }],
  };

  // The key's place on the screen, for the hand it deals: from the layout, not measured.
  const row = Math.min(screenWidth, MAX_ROW);
  const keySpot = centred
    ? {
        x: screenWidth / 2,
        bottom: bottom + HEIGHT - (RING + KEY),
        size: KEY,
        corner: KEY / 2,
      }
    : {
        x: (screenWidth + row) / 2 - KEY_RIGHT - SPACE / 2,
        // The bar's top edge stands RISE under the boss's top, a hairline over its row.
        bottom: bottom + RISE + 1 + ROW - (RING + KEY),
        size: KEY,
        corner: KEY / 2,
      };

  const key = (
    <Key
      onPress={pressKey}
      onLongPress={add.onLongPress}
      // Long enough that a slow tap is still a tap, not the camera.
      delayLongPress={300}
      radius={keySpot.corner}
      accessibilityLabel={add.a11yLabel}
      accessibilityHint="Hold to take a photo"
      accessibilityState={{ expanded: add.open || fanned }}
      faceStyle={[styles.keyFace, { width: keySpot.size, height: keySpot.size - LIP }]}
    >
      <KeyFace open={add.open || fanned} />
    </Key>
  );

  const fan =
    fanned && actions ? (
      <Fan
        actions={actions}
        keyBottom={keySpot.bottom}
        keyX={keySpot.x}
        keySize={keySpot.size}
        keyCorner={keySpot.corner}
        centred={centred}
        onClose={() => setFanned(false)}
        onPick={(action) => {
          setFanned(false);
          action.onPress();
        }}
      />
    ) : null;

  if (!centred) {
    const cx = SPACE / 2;
    return (
      <View pointerEvents="box-none" style={styles.flatHost}>
        {/* The bar and the key over it move as one when the screen first shows. */}
        <Animated.View pointerEvents="box-none" style={rising}>
          <View
            style={[
              styles.flat,
              { paddingBottom: bottom, backgroundColor: theme.popover, borderColor: edge },
              castAbove(theme),
            ]}
          >
            <View style={styles.row}>
              {field ? (
                <View style={[styles.places, styles.field, keyHidden && styles.fieldAlone]}>
                  {field}
                </View>
              ) : (
                <View
                  style={styles.places}
                  onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
                  accessibilityRole="tablist"
                >
                  {washPieces}
                  {items.map(place)}
                </View>
              )}
              {/* The key's room: it stands over it, in the boss. */}
              {keyHidden ? null : <View style={styles.keyRoom} />}
            </View>
          </View>
          {/*
           * The boss and the key, over the bar: a sibling raised over its elevation, because Android
           * stacks siblings by elevation before order, and in the dock's own bounds, because Android
           * does not take a touch outside its parent's.
           */}
          {keyHidden ? null : (
            <View pointerEvents="box-none" style={styles.keyLayer}>
              <View pointerEvents="box-none" style={[styles.row, styles.keyRow]}>
                <View pointerEvents="none" style={styles.places} />
                <View pointerEvents="box-none" style={styles.keyRoom}>
                  <Svg
                    width={SPACE}
                    height={RISE + 3}
                    style={styles.ground}
                    pointerEvents="none"
                    accessibilityElementsHidden
                    importantForAccessibility="no-hide-descendants"
                  >
                    {/* Filled a little past the edge, over the bar's own hairline between the feet. */}
                    <Path
                      d={[
                        `M ${cx - REACH} ${RISE + 2}`,
                        `L ${cx - REACH} ${RISE}`,
                        ...bossArcs(cx),
                        `L ${cx + REACH} ${RISE + 2}`,
                        'Z',
                      ].join(' ')}
                      fill={theme.popover}
                    />
                    <Path
                      d={[`M ${cx - REACH} ${RISE}`, ...bossArcs(cx)].join(' ')}
                      fill="none"
                      stroke={edge}
                      strokeWidth={1}
                    />
                  </Svg>
                  <View pointerEvents="box-none" style={styles.keyCentre}>
                    {key}
                  </View>
                </View>
              </View>
            </View>
          )}
        </Animated.View>
        {fan}
        {children}
      </View>
    );
  }

  return (
    <View
      // Nothing is drawn around the slab, so a tap there belongs to the page behind.
      pointerEvents="box-none"
      style={[styles.bar, { paddingBottom: bottom }]}
    >
      <Animated.View
        pointerEvents="box-none"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        // As wide as its places and the key, never wider than the screen.
        style={[{ height: HEIGHT, width: items.length * SLOT + SPACE, maxWidth: '100%' }, rising]}
      >
        {/*
         * The bar's shadow, cast by a plain view of its shape — a view with no fill of its own casts
         * none on Android — and the outline drawn over it, boss and all.
         */}
        <View
          style={[
            styles.cast,
            { borderRadius: BAR / 2, backgroundColor: theme.popover },
            lift(theme),
          ]}
        />
        {/*
         * Everything drawn on the slab, raised over the shadow's view. Android stacks siblings by
         * elevation before order: under the caster's, the bar, the places and the key were all
         * painted over by a plain white bar. No fill, so this casts nothing itself.
         */}
        <View pointerEvents="box-none" style={styles.face}>
          {width > 0 ? (
            <Svg
              width={width}
              height={HEIGHT + 1}
              style={styles.ground}
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Path
                d={outline(width, width / 2)}
                fill={theme.popover}
                stroke={edge}
                strokeWidth={1}
              />
            </Svg>
          ) : null}

          {/* The places, in the bar under the boss's shoulders. */}
          <View style={styles.track} accessibilityRole="tablist">
            {washPieces}
            <View style={styles.half}>{halves[0].map(place)}</View>
            <View style={{ width: SPACE }} />
            <View style={styles.half}>{halves[1].map(place)}</View>
          </View>

          <View pointerEvents="box-none" style={styles.keyCentre}>
            {key}
          </View>
        </View>
      </Animated.View>
      {fan}
      {children}
    </View>
  );
}

/** The key's face: the + (× while what it opened is open), bold on the copper. */
function KeyFace({ open }: { open: boolean }) {
  const theme = useTheme();
  return <AddGlyph open={open} color={theme.primaryForeground} size={24} />;
}

/**
 * A place's icon from the web's set: muted when you are elsewhere, copper and popped in when you
 * arrive, and solid there where the place has a solid twin.
 */
function TabIcon({
  item,
  focused,
  size,
  ring,
}: {
  item: DockItem;
  focused: boolean;
  size: number;
  /** What the count's ring is cut from: the surface the icon stands on. */
  ring: string;
}) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const [scale] = useState(() => new Animated.Value(1));
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!focused || reduce) return;
    scale.setValue(0.8);
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 24, bounciness: 8 }).start();
  }, [focused, reduce, scale]);

  const count = item.count ?? 0;
  return (
    <Animated.View style={{ transform: [{ scale }] }}>
      <Icon
        name={focused ? (item.activeIcon ?? item.icon) : item.icon}
        size={size}
        color={focused ? theme.primary : theme.mutedForeground}
      />
      {count > 0 ? (
        <View
          style={[
            styles.count,
            {
              borderColor: ring,
              backgroundColor: item.countTone === 'destructive' ? theme.destructive : theme.warning,
            },
          ]}
        >
          <Text
            allowFontScaling={false}
            style={[
              styles.countText,
              {
                color:
                  item.countTone === 'destructive' ? theme.destructiveForeground : theme.background,
              },
            ]}
          >
            {count > 9 ? '9+' : count}
          </Text>
        </View>
      ) : item.dot ? (
        <View style={[styles.dot, { backgroundColor: item.dot, borderColor: ring }]} />
      ) : null}
    </Animated.View>
  );
}

const CARD = 56;
const CARD_GAP = 10;
/** Room round a card in its slot for its shadow: a hardware layer clips to its view's bounds. */
const CARD_PAD = 28;

/**
 * The hand the key deals: each card flies out of the key and lands in a stack above it, nearest
 * first, each turned a little, alternately, like cards dealt from the middle. The page dims behind
 * them, and the key stays where it was, as their ×.
 *
 * Positioned from the dock's own geometry rather than measured on screen, so a modal that starts
 * its own window under the status bar and one that does not land the hand in the same place.
 */
function Fan({
  actions,
  keyBottom,
  keyX,
  keySize,
  keyCorner,
  centred,
  onClose,
  onPick,
}: {
  actions: readonly DockAction[];
  /** The key's distance from the bottom of the screen. */
  keyBottom: number;
  /** The key's centre, from the screen's left. */
  keyX: number;
  /** The key across, and its corner: Home's round one, or the vehicle bar's square tile. */
  keySize: number;
  keyCorner: number;
  /** Dealt straight up from a key in the middle; held from the right over one at the end. */
  centred: boolean;
  onClose: () => void;
  onPick: (action: DockAction) => void;
}) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const { width: screenWidth } = useWindowDimensions();
  const [dim] = useState(() => new Animated.Value(reduce ? 1 : 0));
  const [deal] = useState(() => actions.map(() => new Animated.Value(reduce ? 1 : 0)));
  const closing = useRef(false);
  const base = keyBottom + keySize + spacing.md;

  /*
   * Dealt once the modal's window is up, not on mount: a slow phone takes a few frames to open
   * that window, and a deal started on mount was half over (or done) before anything showed.
   */
  const dealIn = () => {
    if (reduce) return;
    Animated.parallel([
      Animated.timing(dim, { toValue: 1, duration: 140, easing: ease.out, useNativeDriver: true }),
      // All at once, no stagger (user, 2026-12-01: no delays).
      ...deal.map((value) =>
        Animated.spring(value, { toValue: 1, useNativeDriver: true, speed: 28, bounciness: 4 }),
      ),
    ]).start();
  };

  // Each card's flight, made once: a re-render mid-deal would re-attach its native nodes.
  const flight = useMemo(
    () =>
      deal.map((progress, index) => {
        // From the key's centre to where this card lands.
        const rise = base - keyBottom - keySize / 2 + index * (CARD + CARD_GAP) + CARD / 2;
        const turn = centred ? (index % 2 === 0 ? -1 : 1) * (1 + index * 0.5) : -(index + 1) * 1.6;
        return {
          opacity: progress.interpolate({ inputRange: [0, 0.35, 1], outputRange: [0, 1, 1] }),
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) },
            { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
            {
              rotate: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [`${(index % 2 === 0 ? 1 : -1) * 14}deg`, `${turn}deg`],
              }),
            },
          ],
        };
      }),
    [deal, base, keyBottom, keySize, centred],
  );

  /** Every card back into the key at once, then the hand is gone. Once: a second tap is ignored. */
  const fold = (then: () => void) => {
    if (closing.current) return;
    closing.current = true;
    if (reduce) return then();
    Animated.parallel([
      Animated.timing(dim, { toValue: 0, duration: 120, useNativeDriver: true }),
      ...deal.map((value) =>
        Animated.timing(value, {
          toValue: 0,
          duration: 110,
          easing: ease.in,
          useNativeDriver: true,
        }),
      ),
    ]).start(() => then());
  };

  return (
    // Under the status and navigation bars too, so the dim covers the whole screen and the hand's
    // `bottom` is measured from the same edge as the dock's.
    <Modal
      visible
      transparent
      animationType="none"
      onShow={dealIn}
      onRequestClose={() => fold(onClose)}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim, opacity: dim }]}
      >
        <Pressable
          onPress={() => fold(onClose)}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {actions.map((action, index) => {
        // Held from the right: the card's right edge, where it turns from.
        const right = screenWidth - keyX - keySize / 2 + index * 5;
        return (
          <Animated.View
            key={action.key}
            pointerEvents="box-none"
            /*
             * Drawn once into a texture that the flight only moves, scales and turns. Otherwise
             * Android redraws every card each frame at its new size, emoji paths and all, which is
             * what a slow phone could not keep up with. iOS composites layers like this already.
             */
            renderToHardwareTextureAndroid
            style={[
              styles.cardSlot,
              centred
                ? styles.cardCentre
                : {
                    right: right - CARD_PAD,
                    paddingRight: CARD_PAD,
                    alignItems: 'flex-end',
                    // The card's bottom-right corner, inside the slot's room for the shadow.
                    transformOrigin: [screenWidth - right, CARD_PAD + CARD, 0],
                  },
              { bottom: base + index * (CARD + CARD_GAP) - CARD_PAD },
              flight[index],
            ]}
          >
            <PressableScale
              onPress={() => fold(() => onPick(action))}
              accessibilityRole="button"
              accessibilityLabel={action.label}
              accessibilityHint={action.hint}
              scaleTo={0.95}
              style={[styles.card, { backgroundColor: theme.popover }, rimmed(theme), lift(theme)]}
            >
              <View
                style={[
                  styles.coin,
                  {
                    backgroundColor: action.kind || hasArt(action.emoji) ? undefined : theme.muted,
                  },
                ]}
              >
                {action.kind ? (
                  <KindGlyph type={action.kind} size={40} />
                ) : (
                  <Glyph size={hasArt(action.emoji) ? 40 : 24}>{action.emoji}</Glyph>
                )}
              </View>
              {/* Its name alone (user, 2026-12-01): the hint is said, not shown. */}
              <Text
                numberOfLines={1}
                style={[typeScale.label, { flexShrink: 1, color: theme.foreground }]}
              >
                {action.label}
              </Text>
            </PressableScale>
          </Animated.View>
        );
      })}

      {/* The key, where it stood, as the hand's ×. */}
      <View style={[styles.fanKey, { left: keyX - keySize / 2, bottom: keyBottom }]}>
        <Key
          onPress={() => fold(onClose)}
          radius={keyCorner}
          accessibilityLabel="Close"
          faceStyle={[styles.keyFace, { width: keySize, height: keySize - LIP }]}
        >
          <KeyFace open />
        </Key>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingTop: spacing.sm,
    paddingHorizontal: GUTTER,
  },
  ground: { position: 'absolute', top: 0, left: 0 },
  cast: { position: 'absolute', top: RISE, left: 0, right: 0, height: BAR },
  // Over the caster's elevation (`lift`'s 12), so Android draws the slab's face on top of it.
  face: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, elevation: 13 },
  // Home's own band, under the boss: where the places sit.
  track: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: RISE,
    height: BAR,
    flexDirection: 'row',
    alignItems: 'center',
  },
  half: { flex: 1, flexDirection: 'row', alignItems: 'center' },

  flatHost: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  /*
   * The vehicle's bar: a hairline all round it, its sides and foot a point past the screen's edges
   * so only the top edge and its two rounded corners show.
   */
  flat: {
    // Under the boss: the bar's top edge stands RISE under the dock's top.
    marginTop: RISE,
    marginHorizontal: -1,
    marginBottom: -1,
    borderWidth: 1,
    borderTopLeftRadius: TOP_R,
    borderTopRightRadius: TOP_R,
    borderCurve: 'continuous',
  },
  row: {
    width: '100%',
    maxWidth: MAX_ROW,
    minHeight: ROW,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: SIDE,
    paddingRight: KEY_RIGHT,
  },
  places: { flex: 1, height: ROW, flexDirection: 'row', alignItems: 'center' },
  // A line that grows as it is written, the row with it (user: "expand like ChatGPT and Claude").
  field: {
    height: 'auto',
    minHeight: ROW,
    // GarajjAI's 56pt field on the 62pt row: bigger to type in, the row (and the key) unmoved.
    paddingVertical: 3,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
  },
  fieldAlone: { paddingRight: spacing.md },
  keyRoom: { width: SPACE, alignSelf: 'stretch' },
  // Over the bar and its boss, its elevation over the bar's (`castAbove`'s 12).
  keyLayer: { position: 'absolute', top: 0, left: 0, right: 0, elevation: 13 },
  // The row again, from the dock's top: the boss's room and the bar's.
  keyRow: { height: RISE + 1 + ROW, alignItems: 'stretch' },

  // A piece of the wash; how far it stands in, its width and its corners are the dock's.
  washPiece: { position: 'absolute', left: 0, borderCurve: 'continuous' },
  tab: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 0,
  },
  tabLabel: { ...typeScale.caption, fontSize: 11.5, lineHeight: 14, fontWeight: '600' },
  // The vehicle bar's places, a size down inside their bigger tile (user, 2026-11-28).
  tabLabelSmall: { fontSize: 11, lineHeight: 14 },
  keyCentre: { position: 'absolute', top: RING, left: 0, right: 0, alignItems: 'center' },
  keyFace: { alignItems: 'center', justifyContent: 'center' },
  count: {
    position: 'absolute',
    top: -6,
    right: -9,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 999,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { fontSize: 9, fontWeight: '800' },
  dot: {
    position: 'absolute',
    top: -3,
    right: -4,
    width: 10,
    height: 10,
    borderRadius: 999,
    borderWidth: 2,
  },
  cardSlot: { position: 'absolute', left: 0, paddingVertical: CARD_PAD },
  cardCentre: { right: 0, alignItems: 'center' },
  card: {
    height: CARD,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingLeft: 8,
    paddingRight: spacing.lg,
    borderRadius: radius.xxl,
  },
  coin: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fanKey: { position: 'absolute' },
});
