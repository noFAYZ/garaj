import * as Device from 'expo-device';
import { useFocusEffect } from 'expo-router';
import {
  Fragment,
  forwardRef,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewInstance,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import { figure, useTheme } from './theme';

/**
 * Motion, on the web's clock.
 *
 * The same curves `globals.css` names — `--ease-out-quint` and the rest. Screens, counts, drums and
 * dials appear at once: no entrances, staggers or count-ups (user, 2026-12-01). Anything
 * the thumb touches answers on the UI thread (native driver, transform and opacity only), and every
 * movement is skipped under the OS reduce-motion setting: the state still changes, it just does
 * not travel.
 */

export const ease = {
  /** `--ease-out-quint`: arrivals — fast out of the gate, a long soft landing. */
  out: Easing.bezier(0.22, 1, 0.36, 1),
  /** `--ease-standard`: colour and small state changes. */
  standard: Easing.bezier(0.2, 0.75, 0.25, 1),
  /** `--ease-in-out`: things that travel while staying on screen. */
  inOut: Easing.bezier(0.65, 0, 0.35, 1),
  /** Exits: leave quickly, nobody watches something go. */
  in: Easing.bezier(0.7, 0, 0.84, 0),
} as const;

export const spring = {
  /** The web nav pill's spring (`bounce: 0.18, duration: 0.32`): indicators that travel. */
  glide: { speed: 18, bounciness: 6 },
  /** Things that arrive with a little joy: a tick, a badge, a card dealt from the key. */
  pop: { speed: 14, bounciness: 12 },
} as const;

/**
 * A phone with 4 GB of memory or less (Android reports a little under the label): a low-end phone,
 * which gets the app still and plain. Every decorative motion takes its reduce-motion path — no
 * fades on arrival, no count-ups, no sweeping needles, no loops — and the page drops its painted
 * backdrop. On such a phone each of those costs frames the next tap is waiting for.
 * ponytail: memory as the only signal; add the CPU (`Device.deviceYearClass`) if it misjudges.
 */
export const LITE = Platform.OS === 'android' && (Device.totalMemory ?? Infinity) < 5 * 1024 ** 3;

/*
 * The OS reduce-motion setting, read once and kept current — always on for a `LITE` phone.
 * ponytail: one app-lifetime subscription at import, instead of one listener per pressable.
 */
let reduceMotion = LITE;
const listeners = new Set<() => void>();
function setReduceMotion(value: boolean) {
  reduceMotion = value || LITE;
  listeners.forEach((listener) => listener());
}
void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);

export function useReduceMotion(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => reduceMotion,
  );
}

/*
 * Whether the app is in the foreground. One subscription for the app's life, like reduce motion.
 * `currentState` can be unknown for a moment at launch; only background and inactive count as away.
 */
const appActive = () =>
  AppState.currentState !== 'background' && AppState.currentState !== 'inactive';
let active = appActive();
const appListeners = new Set<() => void>();
AppState.addEventListener('change', () => {
  active = appActive();
  appListeners.forEach((listener) => listener());
});

/**
 * Whether this screen is the one being looked at: in front of its navigator, with the app in the
 * foreground. For the loops that never end — a breathing glow, cars on a road, a blinking colon —
 * which otherwise run on behind every tab and every pushed screen, on a phone in a pocket.
 *
 * Only for components inside a navigator screen (every route, and anything they render).
 */
export function useOnScreen(): boolean {
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  const foreground = useSyncExternalStore(
    (listener) => {
      appListeners.add(listener);
      return () => appListeners.delete(listener);
    },
    () => active,
  );
  return focused && foreground;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * A `Pressable` that gives under the thumb and springs back with a little overshoot — the web's
 * `active:scale-[0.99]` on a card, `active:scale-95` on a control, with the release a phone can
 * feel. Scale only: the web never dims what is pressed.
 *
 * `forwardRef` because expo-router's `<Link asChild>` hands its child a ref.
 */
export const PressableScale = forwardRef<
  ViewInstance,
  Omit<PressableProps, 'style'> & { style?: StyleProp<ViewStyle>; scaleTo?: number }
>(function PressableScale({ style, scaleTo = 0.97, onPressIn, onPressOut, ...props }, ref) {
  const reduce = useReduceMotion();
  const [progress] = useState(() => new Animated.Value(0));
  /*
   * Made once, not per render: a new interpolation each render is a new native animated node,
   * detached and re-attached on every re-render of every pressable on the screen.
   */
  const pressed = useMemo(
    () => ({
      transform: [
        { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] }) },
      ],
    }),
    [progress, scaleTo],
  );

  const animateTo = (toValue: 0 | 1) => {
    if (reduce) {
      progress.setValue(toValue);
      return;
    }
    Animated.spring(progress, {
      toValue,
      useNativeDriver: true,
      speed: toValue === 1 ? 60 : 30,
      // Straight down on press, a small quick bounce on release: the button settling back.
      bounciness: toValue === 1 ? 0 : 6,
    }).start();
  };

  return (
    <AnimatedPressable
      {...props}
      ref={ref}
      onPressIn={(event) => {
        animateTo(1);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        animateTo(0);
        onPressOut?.(event);
      }}
      style={[style, pressed]}
    />
  );
});

/**
 * Content as it mounts: straight into place, no fade, no stagger (user, 2026-12-01: "remove all
 * delays and slow animations"). `index` and `distance` are kept so call sites need not change.
 */
export function Rise({
  children,
  style,
}: {
  children: ReactNode;
  index?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={style}>{children}</View>;
}

/** A badge, a tick, a dot that just appeared: there at once, no bounce in. */
export function Pop({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
}) {
  return <View style={style}>{children}</View>;
}

/**
 * The web's `status-ping`: a solid dot with a ring that swells to 2.4× and fades over two seconds.
 * For things that are live — overdue, syncing, now — never for decoration.
 */
export function Pulse({ color, size = 8 }: { color: string; size?: number }) {
  const reduce = useReduceMotion();
  const [wave] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.timing(wave, {
        toValue: 1,
        duration: 2000,
        easing: ease.out,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [wave, reduce]);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      {reduce ? null : (
        <Animated.View
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size,
            backgroundColor: color,
            opacity: wave.interpolate({ inputRange: [0, 0.7, 1], outputRange: [0.65, 0, 0] }),
            transform: [
              { scale: wave.interpolate({ inputRange: [0, 0.7, 1], outputRange: [1, 2.4, 2.4] }) },
            ],
          }}
        />
      )}
      <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color }} />
    </View>
  );
}

/** A headline number: its value at once, no count-up (user, 2026-12-01). */
export function CountUp({
  value,
  format = (n) => Math.round(n).toLocaleString(),
  style,
  ...text
}: {
  value: number;
  format?: (value: number) => string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
  minimumFontScale?: number;
  maxFontSizeMultiplier?: number;
}) {
  return (
    <Text {...text} style={style}>
      {format(value)}
    </Text>
  );
}

/**
 * The web's odometer: a drum per digit, leading zeros and all, showing the reading at once (no
 * roll: user, 2026-12-01). Leading zeros
 * and the thousands commas are quieter than the digits that count. `null` is a reading nobody has
 * taken: dashes, not zeros, because zero is a reading.
 *
 * Each drum is a window onto a column of 0–9 set to its digit; the shading top and
 * bottom (the web's inset `--drum-edge`) is one gradient over the whole row.
 */
export function Odometer({
  value,
  digits = 6,
  size = 26,
  drums = true,
  style,
}: {
  value: number | null;
  digits?: number;
  /** The digits' font size; the drums are sized from it. */
  size?: number;
  /** The web's `odo-drums`: each digit in its own drum. Off for a bare rolling figure. */
  drums?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const line = Math.round(size * 1.3);
  if (value === null) {
    return (
      <Text style={[figure, { fontSize: size, lineHeight: line, color: theme.mutedForeground }]}>
        ———
      </Text>
    );
  }
  const text = String(Math.max(0, Math.round(value))).padStart(digits, '0');
  const firstSignificant = [...text].findIndex((digit) => digit !== '0');

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={Math.round(value).toLocaleString()}
      style={[styles.odometer, style]}
    >
      {[...text].map((digit, index) => (
        <Fragment key={index}>
          {/* Thousands separators counted from the right, so seven digits still group correctly. */}
          {index > 0 && (text.length - index) % 3 === 0 ? (
            <Text
              style={[
                figure,
                {
                  fontSize: size * 0.8,
                  lineHeight: line,
                  color: theme.mutedForeground,
                  marginHorizontal: drums ? -1 : 0,
                },
              ]}
            >
              ,
            </Text>
          ) : null}
          <Drum
            digit={Number(digit)}
            size={size}
            line={line}
            drum={drums}
            quiet={firstSignificant === -1 || index < firstSignificant}
          />
        </Fragment>
      ))}
      {drums ? (
        // The drums' rounding: light falls off toward the top and bottom of each window.
        <Svg
          pointerEvents="none"
          style={StyleSheet.absoluteFill}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Defs>
            <LinearGradient id="drum" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={theme.background} stopOpacity={0.85} />
              <Stop offset="0.3" stopColor={theme.background} stopOpacity={0} />
              <Stop offset="0.7" stopColor={theme.background} stopOpacity={0} />
              <Stop offset="1" stopColor={theme.background} stopOpacity={0.85} />
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill="url(#drum)" />
        </Svg>
      ) : null}
    </View>
  );
}

function Drum({
  digit,
  size,
  line,
  drum,
  quiet,
}: {
  digit: number;
  size: number;
  line: number;
  drum: boolean;
  quiet: boolean;
}) {
  const theme = useTheme();

  return (
    <View
      style={[
        { height: line, overflow: 'hidden' },
        drum
          ? {
              paddingHorizontal: Math.round(size * 0.12),
              marginHorizontal: Math.max(1, Math.round(size * 0.04)),
              borderRadius: Math.round(size * 0.22),
              backgroundColor: theme.cardRaised,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.border,
            }
          : null,
      ]}
    >
      <View style={{ transform: [{ translateY: -digit * line }] }}>
        {Array.from({ length: 10 }, (_, n) => (
          <Text
            key={n}
            style={[
              figure,
              {
                fontSize: size,
                lineHeight: line,
                height: line,
                fontWeight: '600',
                // Android pads a line for accents; in a drum that offsets every digit.
                includeFontPadding: false,
                textAlignVertical: 'center',
                color: quiet ? theme.mutedForeground : theme.foreground,
              },
            ]}
          >
            {n}
          </Text>
        ))}
      </View>
    </View>
  );
}

/**
 * A ring gauge drawn to `progress` (0–1), no sweep (user, 2026-12-01). The centre is the
 * caller's: a figure, a glyph.
 */
export function Ring({
  progress,
  size = 96,
  stroke = 8,
  color,
  track,
  children,
}: {
  progress: number;
  size?: number;
  stroke?: number;
  color: string;
  track: string;
  children?: ReactNode;
}) {
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const target = Math.max(0, Math.min(1, progress));

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg
        width={size}
        height={size}
        style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}
      >
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - target)}
        />
      </Svg>
      {children}
    </View>
  );
}

/*
 * The web's 270° gauge (`components/ui/instruments.tsx`), point for point: zero at the bottom
 * left, full at the bottom right, the open quarter at the bottom for the readout. Drawn on the
 * web's 200-unit box so the two read the same at any size.
 */
const GAUGE_START = 135;
const GAUGE_SWEEP = 270;
const GAUGE_R = 84;
const GAUGE_LENGTH = (GAUGE_R * GAUGE_SWEEP * Math.PI) / 180;
const polar = (r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return [100 + r * Math.cos(rad), 100 + r * Math.sin(rad)] as const;
};
const gaugeArc = (from: number, to: number) => {
  const [x0, y0] = polar(GAUGE_R, from);
  const [x1, y1] = polar(GAUGE_R, to);
  return `M ${x0} ${y0} A ${GAUGE_R} ${GAUGE_R} 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`;
};
const GAUGE_TRACK = gaugeArc(GAUGE_START, GAUGE_START + GAUGE_SWEEP);
const GAUGE_TICKS = Array.from({ length: 41 }, (_, i) => GAUGE_START + (GAUGE_SWEEP * i) / 40);

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * A needle gauge — the web's `Gauge`. `progress` is 0–1 of the dial and pins at the stops; the
 * needle turns on whatever drives it, the native driver included. `color` draws the reading's arc
 * behind the needle, which is an SVG prop and so needs a JS-driven `progress` (`useIgnition`).
 * `redlineFrom` paints the last stretch of the track; `marks` sets figures round the dial, evenly
 * from zero to full, with the major ticks under them. `bare` drops the ticks and draws the rest
 * heavier, for a dial small enough to sit beside its figure.
 *
 * The drawing is decoration: `label` is what a screen reader hears, and `children` — the readout
 * in the open quarter — is real text for everyone else.
 */
export function Gauge({
  progress,
  size = 128,
  color,
  redlineFrom,
  marks,
  bare = false,
  label,
  children,
}: {
  progress: Animated.Value | Animated.AnimatedInterpolation<number>;
  size?: number;
  color?: string;
  redlineFrom?: number;
  marks?: readonly string[];
  bare?: boolean;
  label: string;
  children?: ReactNode;
}) {
  const theme = useTheme();
  const every = marks && marks.length > 1 ? 40 / (marks.length - 1) : 10;
  // On the 200-unit box: a bare dial is drawn at a fifth of the size, so its lines are heavier.
  const weight = bare ? 24 : 5;
  // ponytail: RN 0.88's Value/Interpolation interpolate() overloads don't unify; same method at runtime.
  const dial = progress as Animated.Value;
  const turn = dial.interpolate({
    inputRange: [0, 1],
    outputRange: [`${GAUGE_START}deg`, `${GAUGE_START + GAUGE_SWEEP}deg`],
    extrapolate: 'clamp',
  });
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ width: size, height: size }}
    >
      <Svg width={size} height={size} viewBox="0 0 200 200" style={StyleSheet.absoluteFill}>
        {(bare ? [] : GAUGE_TICKS).map((deg, i) => {
          const major = i % every === 0;
          const [x1, y1] = polar(major ? 64 : 69, deg);
          const [x2, y2] = polar(74, deg);
          return (
            <Line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={major ? theme.mutedForeground : theme.borderStrong}
              strokeWidth={major ? 1.75 : 1}
              strokeLinecap="round"
            />
          );
        })}
        {marks?.map((mark, i) => {
          const [x, y] = polar(50, GAUGE_START + (GAUGE_SWEEP * i) / (marks.length - 1));
          const red = redlineFrom !== undefined && i / (marks.length - 1) >= redlineFrom;
          return (
            <SvgText
              key={mark}
              x={x}
              y={y + 5}
              fontSize={14}
              fontFamily="CascadiaMono_600SemiBold"
              textAnchor="middle"
              fill={red ? theme.destructive : theme.mutedForeground}
            >
              {mark}
            </SvgText>
          );
        })}
        <Path
          d={GAUGE_TRACK}
          fill="none"
          stroke={theme.muted}
          strokeWidth={weight}
          strokeLinecap="round"
        />
        {redlineFrom !== undefined ? (
          <Path
            d={gaugeArc(GAUGE_START + GAUGE_SWEEP * redlineFrom, GAUGE_START + GAUGE_SWEEP)}
            fill="none"
            stroke={theme.destructive}
            strokeOpacity={0.55}
            strokeWidth={weight}
            strokeLinecap="round"
          />
        ) : null}
        {color ? (
          <AnimatedPath
            d={GAUGE_TRACK}
            fill="none"
            stroke={color}
            strokeWidth={weight}
            strokeLinecap="round"
            strokeDasharray={`${GAUGE_LENGTH} ${GAUGE_LENGTH}`}
            strokeDashoffset={dial.interpolate({
              inputRange: [0, 1],
              outputRange: [GAUGE_LENGTH, 0],
              extrapolate: 'clamp',
            })}
          />
        ) : null}
      </Svg>
      {/* The needle turns as a view, so a native-driven reading turns it on the UI thread. */}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { transform: [{ rotate: turn }] }]}
      >
        <Svg width={size} height={size} viewBox="0 0 200 200">
          <Line
            x1={100}
            y1={100}
            x2={158}
            y2={100}
            stroke={theme.foreground}
            strokeWidth={bare ? 14 : 2.5}
            strokeLinecap="round"
          />
          <Circle
            cx={100}
            cy={100}
            r={bare ? 20 : 7}
            fill={bare ? theme.foreground : theme.background}
            stroke={theme.foreground}
            strokeWidth={bare ? 0 : 2}
          />
        </Svg>
      </Animated.View>
      {children ? (
        <View pointerEvents="none" style={[styles.gaugeReadout, { bottom: size * 0.03 }]}>
          {children}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A gauge's progress: the reading at once, no needle sweep to the stop and back (user, 2026-12-01).
 * An Animated value because `Gauge` takes one.
 */
export function useIgnition(fraction: number) {
  const target = Math.max(0, Math.min(1, fraction));
  const [progress] = useState(() => new Animated.Value(target));
  useEffect(() => progress.setValue(target), [progress, target]);
  return progress;
}

/**
 * A scroll position for the collapsing large-title header: hand `onScroll` to an
 * `Animated.ScrollView` / `FlatList` / `SectionList`, and `y` to `CompactHeader`.
 */
export function useScrollY() {
  const [y] = useState(() => new Animated.Value(0));
  const [onScroll] = useState(() =>
    Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true }),
  );
  return { y, onScroll };
}

const styles = StyleSheet.create({
  odometer: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start' },
  gaugeReadout: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
});

/**
 * The time, kept current: a clock on the page re-renders every `every` ms (half a minute by
 * default — a greeting and a dash need nothing finer), and stops when the page unmounts.
 */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}
