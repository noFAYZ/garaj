import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { composite } from '@vehicle-os/ui';
import { ease, PressableScale, Rise, useReduceMotion } from '@/lib/motion';
import { spacing, typeScale, useTheme, type Theme } from '@/lib/theme';

/*
 * The welcome, drawn after the user's reference (2026-11-29): a full-bleed copper sky over hills and
 * a road, a copper coupe driving on it, and a white card standing on the ground below — dots, a copper
 * title, one line, and a round arrow key. The picture stays; the card's words turn, by a swipe or the
 * key, and the key on the last one opens the form on Create account (the form has its own Sign in).
 */

const SCENES = [
  {
    title: 'All your vehicles',
    line: 'Cars, bikes, boats — every fill-up, service and paper in one garage.',
  },
  {
    title: 'Log it in a line',
    line: "Type a fill-up or a service the way you'd say it. We fill in the rest.",
  },
  {
    title: 'Never miss a service',
    line: 'A nudge before oil, tyres, insurance or tax fall due.',
  },
  {
    title: 'Know what it costs',
    line: "Monthly spend, fuel economy and today's pump prices at a glance.",
  },
] as const;

const CARD_MARGIN = spacing.md;

/** The page's copper at a strength, made solid over the page — so layers never show through. */
const tint = (theme: Theme, strength: number) =>
  composite(
    `${theme.primary}${Math.round(strength * 255)
      .toString(16)
      .padStart(2, '0')}`,
    theme.background,
  );

export function Welcome({ onFinish }: { onFinish: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reduce = useReduceMotion();
  const pager = useRef<ScrollViewInstance>(null);
  const [index, setIndex] = useState(0);
  const page = width - CARD_MARGIN * 2;
  const last = index === SCENES.length - 1;

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(SCENES.length - 1, next));
    pager.current?.scrollTo({ x: clamped * page, animated: !reduce });
    setIndex(clamped);
  };
  const settle = (event: NativeSyntheticEvent<NativeScrollEvent>) =>
    setIndex(Math.round(event.nativeEvent.contentOffset.x / page));

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <Sky />

      <View style={[styles.hero, { paddingTop: insets.top }]}>
        <Scene />
      </View>

      {/* The land the card stands on: the verge's colour, paling into the page. */}
      <View>
        <Rise
          index={1}
          style={[
            styles.card,
            {
              borderWidth: 0,
              borderColor: theme.hairline,
              // Clear of the phone's own buttons (3-button nav / gesture bar) under the card.
              paddingBottom: spacing.xl + insets.bottom,
            },
          ]}
        >
          <Dots index={index} count={SCENES.length} />

          <ScrollView
            ref={pager}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            onMomentumScrollEnd={settle}
            accessibilityRole="adjustable"
            accessibilityLabel={`${SCENES[index]!.title}. ${SCENES[index]!.line}`}
            accessibilityValue={{ text: `${index + 1} of ${SCENES.length}` }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) =>
              go(index + (event.nativeEvent.actionName === 'increment' ? 1 : -1))
            }
          >
            {SCENES.map((scene) => (
              <View key={scene.title} style={[styles.words, { width: page }]}>
                <Text style={[styles.title, { color: theme.foreground }]}>{scene.title}</Text>
                <Text style={[typeScale.body, styles.line, { color: theme.mutedForeground }]}>
                  {scene.line}
                </Text>
              </View>
            ))}
          </ScrollView>

          <PressableScale
            onPress={() => (last ? onFinish() : go(index + 1))}
            accessibilityRole="button"
            accessibilityLabel={last ? 'Get started' : 'Next'}
            scaleTo={0.92}
            style={[styles.key, { backgroundColor: theme.primary }]}
          >
            <Ionicons name="arrow-forward" size={24} color={theme.primaryForeground} />
          </PressableScale>
        </Rise>
      </View>
    </View>
  );
}

/**
 * The sky: copper at the top, paling toward the horizon — the app's own colour, so it holds in both
 * schemes.
 */
function Sky() {
  const theme = useTheme();
  return (
    <Svg
      style={StyleSheet.absoluteFill}
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={theme.muted} stopOpacity={theme.dark ? 0.5 : 0.55} />
          <Stop offset="0.5" stopColor={theme.primary} stopOpacity={0.18} />
          <Stop offset="1" stopColor={theme.muted} stopOpacity={0.1} />
        </LinearGradient>
      </Defs>
      <Rect width="100" height="100" fill="url(#sky)" />
    </Svg>
  );
}

/*
 * The scene, authored on a 390 × 300 board drawn at the screen's width and standing on the card.
 * Its top is open, so the sky shows through; the hills and ground are solid copper tints, paler with
 * distance, so the far hills melt into the sky and the verge runs on into the land under the card.
 * Shapes and gradients only: react-native-svg filters crash Android.
 */
const BOARD = { w: 390, h: 300 };
/** The road's dashes: their centre line, length and spacing. */
const LANE = { y: 244, dash: 24, gap: 54 };
/** Where the car is drawn on the board: its 240 × 100 drawing, scaled, wheels on the near lane. */
const CAR = { x: 73, y: 169, s: 0.98 };
/** The car's wheels, in its own drawing. */
const WHEELS = [
  { cx: 56, cy: 80 },
  { cx: 188, cy: 80 },
];
const WHEEL_R = 19;

function Scene() {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const { width } = useWindowDimensions();
  const k = width / BOARD.w;
  const asphalt = theme.dark ? ['#3A302B', '#241D19'] : ['#5A4A41', '#3A2F2A'];
  const ink = theme.dark ? '#E8B48C' : '#8A4A2A';

  // One clock for the drive: the road rolls back under the car, its wheels turn, it rides a little.
  const [drive] = useState(() => new Animated.Value(0));
  const [ride] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduce) {
      drive.setValue(0);
      ride.setValue(0);
      return;
    }
    const roll = Animated.loop(
      Animated.timing(drive, {
        toValue: 1,
        duration: 600,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    const bob = Animated.loop(
      Animated.sequence([
        Animated.timing(ride, {
          toValue: 1,
          duration: 420,
          easing: ease.inOut,
          useNativeDriver: true,
        }),
        Animated.timing(ride, {
          toValue: 0,
          duration: 420,
          easing: ease.inOut,
          useNativeDriver: true,
        }),
      ]),
    );
    roll.start();
    bob.start();
    return () => {
      roll.stop();
      bob.stop();
    };
  }, [drive, ride, reduce]);

  const height = BOARD.h * k;
  const board = { width, height, viewBox: `0 0 ${BOARD.w} ${BOARD.h}` };
  const lift = ride.interpolate({ inputRange: [0, 1], outputRange: [0, -0.9 * k] });
  const spin = drive.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });

  return (
    <View
      style={{ width, height }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg {...board}>
        <Defs>
          <RadialGradient id="sun-glow" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#FFF1D2" stopOpacity={theme.dark ? 0.3 : 0.9} />
            <Stop offset="1" stopColor="#FFF1D2" stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="road" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={asphalt[0]} />
            <Stop offset="1" stopColor={asphalt[1]} />
          </LinearGradient>
        </Defs>

        {/* The sun, setting behind the hills, and its glow in the sky. */}
        <Circle cx="300" cy="150" r="120" fill="url(#sun-glow)" />
        <Circle cx="300" cy="150" r="28" fill="#FFE6B8" fillOpacity={theme.dark ? 0.5 : 1} />

        {/* Two clouds and two birds, small and pale. */}
        <Path
          d="M40 70 C40 60 54 55 62 60 C67 50 86 50 91 62 C101 60 108 67 104 75 L44 75 C38 75 36 72 40 70 Z"
          fill="#FFFFFF"
          fillOpacity={theme.dark ? 0.08 : 0.6}
        />
        <Path
          d="M232 40 C234 33 244 31 249 36 C254 29 268 31 270 40 C277 40 280 46 276 49 L236 49 C231 49 229 44 232 40 Z"
          fill="#FFFFFF"
          fillOpacity={theme.dark ? 0.06 : 0.5}
        />
        <Path
          d="M150 96 q5 -5 10 0 q5 -5 10 0 M176 86 q4 -4 8 0 q4 -4 8 0"
          stroke={ink}
          strokeOpacity={0.5}
          strokeWidth={1.6}
          strokeLinecap="round"
          fill="none"
        />

        {/* Hills, far then near: solid tints, deepening with nearness. */}
        <Path
          d="M-4 170 C44 146 96 146 146 160 C196 174 236 142 292 152 C336 160 362 148 394 155 L394 304 L-4 304 Z"
          fill={tint(theme, theme.dark ? 0.16 : 0.24)}
        />
        <Path
          d="M-4 191 C64 170 124 178 178 186 C240 196 306 170 394 183 L394 304 L-4 304 Z"
          fill={tint(theme, theme.dark ? 0.22 : 0.32)}
        />
        {[
          [22, 184, 0.9],
          [40, 180, 0.7],
          [352, 178, 0.8],
          [370, 182, 1],
        ].map(([x, y, s]) => (
          <G key={x} transform={`translate(${x} ${y}) scale(${s})`}>
            <Rect x="-1.4" y="0" width="2.8" height="9" rx="1.4" fill={ink} fillOpacity={0.7} />
            <Circle cx="0" cy="-3" r="8" fill={tint(theme, theme.dark ? 0.4 : 0.5)} />
          </G>
        ))}

        {/* The verge, the road and its edges. */}

        <Rect x="-4" y="216" width="398" height="58" fill="url(#road)" />
        <Rect x="-4" y="216" width="398" height="1.5" fill="#FFF6EC" fillOpacity={0.4} />
        <Rect x="-4" y="271" width="398" height="2.5" fill="#FFF6EC" fillOpacity={0.5} />
      </Svg>

      {/* The dashes, rolling back: wider than the screen by one gap, so the loop never shows. */}
      <Animated.View
        style={[
          styles.lane,
          {
            top: (LANE.y - 2) * k,
            width: width + LANE.gap * k,
            height: Math.max(3, 4 * k),
            transform: [
              {
                translateX: drive.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, -LANE.gap * k],
                }),
              },
            ],
          },
        ]}
      >
        {Array.from({ length: Math.ceil(BOARD.w / LANE.gap) + 2 }, (_, place) => (
          <View
            key={place}
            style={[
              styles.dash,
              { left: place * LANE.gap * k, width: LANE.dash * k, height: Math.max(3, 4 * k) },
            ]}
          />
        ))}
      </Animated.View>

      {/* The car's shadow stays on the road; the car rides above it. */}
      <Svg {...board} style={StyleSheet.absoluteFill}>
        <Ellipse
          cx={CAR.x + 124 * CAR.s}
          cy={CAR.y + 99 * CAR.s}
          rx={118 * CAR.s}
          ry={5}
          fill="#000000"
          fillOpacity={0.3}
        />
        {/* Speed behind it. */}
        {[
          [24, 204, 64],
          [8, 222, 56],
          [28, 240, 68],
        ].map(([x0, y, x1]) => (
          <Path
            key={y}
            d={`M${x0} ${y} L${x1} ${y}`}
            stroke="#FFFFFF"
            strokeOpacity={theme.dark ? 0.35 : 0.75}
            strokeWidth={3}
            strokeLinecap="round"
          />
        ))}
      </Svg>

      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ translateY: lift }] }]}>
        <Svg {...board}>
          <G transform={`translate(${CAR.x} ${CAR.y}) scale(${CAR.s})`}>
            <Coupe />
          </G>
        </Svg>
      </Animated.View>

      {WHEELS.map((wheel) => {
        const r = WHEEL_R * CAR.s * k;
        return (
          <Animated.View
            key={wheel.cx}
            style={{
              position: 'absolute',
              left: (CAR.x + wheel.cx * CAR.s) * k - r,
              top: (CAR.y + wheel.cy * CAR.s) * k - r,
              width: r * 2,
              height: r * 2,
              transform: [{ rotate: spin }],
            }}
          >
            <Wheel size={r * 2} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/**
 * The car, side on and facing its way (right, the way the road rolls): a copper fastback with the
 * proportions that say which end is which (user: it read as reversing) — a long bonnet ahead of a
 * raked screen, the cabin set back, the roof falling in one long line to a short tail with a
 * ducktail lip. Lit from above, a gloss band along the shoulder, dark glass in bright trim, a
 * darker sill, the head lamp's beam on the road ahead. Drawn on 240 × 100 (wheels touch y 99);
 * the wheels are drawn apart (`Wheel`) so they can turn.
 */
function Coupe() {
  return (
    <>
      <Defs>
        <LinearGradient id="coupe-body" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#F6A872" />
          <Stop offset="0.42" stopColor="#DE6F34" />
          <Stop offset="1" stopColor="#9E4318" />
        </LinearGradient>
        <LinearGradient id="coupe-gloss" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0} />
          <Stop offset="0.55" stopColor="#FFFFFF" stopOpacity={0.42} />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.08} />
        </LinearGradient>
        <LinearGradient id="coupe-glass" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#4A5672" />
          <Stop offset="1" stopColor="#161925" />
        </LinearGradient>
        <LinearGradient id="coupe-beam" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor="#FFF3C4" stopOpacity={0.55} />
          <Stop offset="1" stopColor="#FFF3C4" stopOpacity={0} />
        </LinearGradient>
      </Defs>

      {/* The head lamp's beam, laid on the road ahead. */}
      <Path d="M236 60 L314 52 L314 96 L236 70 Z" fill="url(#coupe-beam)" />

      {/*
       * Body and cabin in one sweep, tail to nose: bumper, short deck, the fastback's long fall,
       * roof, raked screen, the long bonnet, the nose.
       */}
      <Path
        d="M16 84 L13 71 C12.5 64 15 59 22 57 C28 55.5 36 54.5 44 53.5 C56 44 72 30 96 24.5 C106 22.5 118 22 128 23 C140 25.5 151 34 161 45.5 C180 47 204 49.5 222 53.5 C231 55.5 237 60 238 67 L237.5 75 C237 80.5 234.5 84 230 84 Z"
        fill="url(#coupe-body)"
      />
      {/* The ducktail's lip, at the end of the deck. */}
      <Path d="M22 56.6 L40 54.2 L40.5 56.4 L23.5 58.8 Z" fill="#9A4218" />
      {/* The sill in shade, and the arches the wheels sit in. */}
      <Path d="M18 76 L236.5 76 L235 84 L17 84 Z" fill="#6E2C0E" fillOpacity={0.45} />
      {WHEELS.map(({ cx }) => (
        <Path
          key={cx}
          d={`M${cx - 24} 84 L${cx - 24} 80 A24 24 0 0 1 ${cx + 24} 80 L${cx + 24} 84 Z`}
          fill="#2B1408"
        />
      ))}

      {/* The gloss along the shoulder, and the crease under it catching the light. */}
      <Path
        d="M30 56 C80 51.5 160 49.5 228 55.5 L228 59 C160 54 80 56 30 60 Z"
        fill="url(#coupe-gloss)"
      />
      <Path
        d="M34 66.5 C100 63.5 170 62.5 231 65.5"
        stroke="#FFFFFF"
        strokeOpacity={0.3}
        strokeWidth={1.2}
        strokeLinecap="round"
        fill="none"
      />

      {/* Glass, split by the pillar, in a bright trim, with a sheen across it. */}
      <Path d="M68 47.6 C79 37.5 92 30 106 27.4 L111 27.2 L111 47.2 Z" fill="url(#coupe-glass)" />
      <Path d="M116 47 L116 27 L125 26.9 C135 28.6 144 35.4 151 45.8 Z" fill="url(#coupe-glass)" />
      <Path
        d="M66 48.2 C78 37 92 29.2 106 26.6 L126 26.2 C136.5 27.9 145.5 35 153 46.2"
        stroke="#F3EEE8"
        strokeOpacity={0.8}
        strokeWidth={1.2}
        strokeLinecap="round"
        fill="none"
      />
      <Path d="M84 45 L98 31 L103 30.4 L90 45 Z" fill="#FFFFFF" fillOpacity={0.18} />
      <Path d="M128 45.5 L139 32.5 L142.5 33.6 L133 45.5 Z" fill="#FFFFFF" fillOpacity={0.14} />

      {/* The door's seams, its flush handle, and the mirror at the screen's foot. */}
      {['M112 48.5 C111.5 58 112 68 113.5 76', 'M152 47.5 C151 58 151.5 68 153 76'].map((d) => (
        <Path key={d} d={d} stroke="#7E3311" strokeOpacity={0.5} strokeWidth={1.1} fill="none" />
      ))}
      <Rect x="119" y="56" width="13" height="2.6" rx="1.3" fill="#FFFFFF" fillOpacity={0.5} />
      <Path d="M147 44 L155.5 40.5 L158.5 43 L151.5 47.5 Z" fill="#B9521F" />

      {/* Lamps: the slim head lamp and its running light, the tail lamp's strip. */}
      <Path
        d="M219 55.4 C227 55.8 233 57.6 236.5 60.5 L224.5 61.2 C221.8 59.6 220 57.6 219 55.4 Z"
        fill="#FFF6D6"
      />
      <Path d="M204 53 L225 55.2" stroke="#FFF6D6" strokeWidth={1.2} strokeLinecap="round" />
      <Path d="M13 59.6 L26 57.9 L26 61.9 L13 63.6 Z" fill="#E8453C" />
      {/* The nose's intake and the rear diffuser. */}
      <Rect x="211" y="72.5" width="23" height="3.2" rx="1.6" fill="#2A140A" fillOpacity={0.6} />
      <Rect x="15" y="78" width="18" height="4" rx="1.5" fill="#2A140A" fillOpacity={0.6} />
    </>
  );
}

/** A wheel: tyre, a silver rim of five doubled spokes round a copper ring, a hub. It turns whole. */
function Wheel({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox="-20 -20 40 40">
      <Defs>
        <RadialGradient id="rim" cx="40%" cy="35%" r="70%">
          <Stop offset="0" stopColor="#F4F1EE" />
          <Stop offset="1" stopColor="#A9A29C" />
        </RadialGradient>
      </Defs>
      <Circle r="20" fill="#1C191F" />
      <Circle r="18.4" fill="none" stroke="#38333D" strokeWidth={1.2} />
      <Circle r="13.6" fill="url(#rim)" />
      <Circle r="11.2" fill="#3A3438" />
      {[0, 72, 144, 216, 288].flatMap((angle) =>
        [-7, 7].map((spread) => (
          <Rect
            key={`${angle}${spread}`}
            x="-0.9"
            y="-12.6"
            width="1.8"
            height="10"
            rx="0.9"
            fill="url(#rim)"
            transform={`rotate(${angle + spread})`}
          />
        )),
      )}
      <Circle r="11.2" fill="none" stroke="#D9692F" strokeWidth={0.9} />
      <Circle r="3.6" fill="url(#rim)" />
      <Circle r="1.4" fill="#5E5753" />
    </Svg>
  );
}

function Dots({ index, count }: { index: number; count: number }) {
  const theme = useTheme();
  return (
    <View
      style={styles.dots}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {Array.from({ length: count }, (_, place) => (
        <Dot key={place} on={place === index} color={theme.primary} off={theme.borderStrong} />
      ))}
    </View>
  );
}

function Dot({ on, color, off }: { on: boolean; color: string; off: string }) {
  const reduce = useReduceMotion();
  const [grow] = useState(() => new Animated.Value(on ? 1 : 0));
  useEffect(() => {
    const target = on ? 1 : 0;
    if (reduce) return grow.setValue(target);
    // Width, so on the JS driver: three small views, a few frames.
    Animated.timing(grow, {
      toValue: target,
      duration: 160,
      easing: ease.out,
      useNativeDriver: false,
    }).start();
  }, [on, grow, reduce]);
  return (
    <Animated.View
      style={[
        styles.dot,
        {
          width: grow.interpolate({ inputRange: [0, 1], outputRange: [7, 22] }),
          backgroundColor: grow.interpolate({ inputRange: [0, 1], outputRange: [off, color] }),
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  // The scene, standing on the card's land; the card rises over the road's near edge.
  hero: { flex: 1, justifyContent: 'flex-end' },
  card: {
    marginTop: -spacing.lg,

    paddingTop: spacing.xl,
    paddingBottom: spacing.xl,
    gap: spacing.lg,
    borderRadius: 0,

    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  dots: { flexDirection: 'row', gap: 6, alignSelf: 'center' },
  dot: { height: 7, borderRadius: 3.5 },
  words: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xl },
  title: { fontSize: 30, lineHeight: 38, fontWeight: '800', letterSpacing: -0.8 },
  line: { textAlign: 'center', minHeight: 44 },
  key: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lane: { position: 'absolute', left: 0 },
  dash: { position: 'absolute', top: 0, borderRadius: 3, backgroundColor: '#F7CF6A' },
});
