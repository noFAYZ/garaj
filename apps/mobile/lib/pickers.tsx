import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DuoTick, Icon, type IconName } from './instrument';
import { ease, PressableScale, useReduceMotion } from './motion';
import { figure, lift, radius, rimmed, spacing, typeScale, useTheme } from './theme';

export interface MenuOption {
  readonly label: string;
  readonly icon: IconName;
  readonly destructive?: boolean;
  readonly onPress: () => void;
}

/**
 * A sheet over a dimmed page. The dim fades in place while the sheet rises from the foot, and both
 * leave the same way before it unmounts — the system's slide carried the dim up with the sheet, a
 * dark block sliding in and snapping off (user: "glitchy"). Drawn under the status and navigation
 * bars, so the dim reaches every edge. Under reduce motion it simply appears and goes.
 *
 * `children` is given `close`, which plays the leaving before calling `onClose`.
 */
function SheetFrame({
  onClose,
  children,
}: {
  onClose: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const { height } = useWindowDimensions();
  const [shown] = useState(() => new Animated.Value(reduce ? 1 : 0));
  const leaving = useRef(false);

  useEffect(() => {
    if (reduce) return;
    const rise = Animated.timing(shown, {
      toValue: 1,
      duration: 180,
      easing: ease.out,
      useNativeDriver: true,
    });
    rise.start();
    return () => rise.stop();
  }, [shown, reduce]);

  const close = () => {
    if (leaving.current) return;
    leaving.current = true;
    if (reduce) return onClose();
    Animated.timing(shown, {
      toValue: 0,
      duration: 140,
      easing: Easing.in(Easing.cubic),
      useNativeDriver: true,
    }).start(() => onClose());
  };

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={close}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim, opacity: shown }]}
      />
      <Pressable
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        {/* Lifts with the keyboard, for a sheet that holds a field. */}
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Animated.View
            style={{
              transform: [
                {
                  translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }),
                },
              ],
            }}
          >
            {children(close)}
          </Animated.View>
        </KeyboardAvoidingView>
      </Pressable>
    </Modal>
  );
}

/**
 * A few actions as a sheet — the app's own ⋯ menu, drawn like the + sheet rather than the system's
 * action sheet. A title with a line under it and one destructive row makes it a confirm as well.
 */
export function MenuSheet({
  title,
  message,
  options = [],
  children,
  onClose,
}: {
  title: string;
  message?: string;
  options?: readonly MenuOption[];
  /** Anything that is not a row of actions — a grid to choose from — under the title. */
  children?: ReactNode;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <SheetFrame onClose={onClose}>
      {(close) => (
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={[
            {
              backgroundColor: theme.popover,
              borderTopLeftRadius: radius.xxxl + 4,
              borderTopRightRadius: radius.xxxl + 4,
              borderBottomWidth: 0,
              paddingTop: spacing.sm + 2,
              paddingHorizontal: spacing.lg,
              paddingBottom: insets.bottom + spacing.lg,
              gap: spacing.md,
            },
            rimmed(theme),
            lift(theme),
          ]}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 40,
              height: 5,
              borderRadius: 999,
              backgroundColor: theme.borderStrong,
            }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[typeScale.title, { color: theme.foreground }]}>
                {title}
              </Text>
              {message ? (
                <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>{message}</Text>
              ) : null}
            </View>
            <PressableScale
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              style={{
                width: 32,
                height: 32,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme.muted,
              }}
            >
              <Icon name="close" size={18} color={theme.foreground} />
            </PressableScale>
          </View>
          {children}
          <View
            style={{ borderRadius: radius.lg, overflow: 'hidden', gap: StyleSheet.hairlineWidth }}
          >
            {options.map((option) => {
              const ink = option.destructive ? theme.destructive : theme.foreground;
              return (
                <PressableScale
                  key={option.label}
                  onPress={() => {
                    option.onPress();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  scaleTo={0.98}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.md,
                    minHeight: 54,
                    paddingHorizontal: spacing.md,
                    backgroundColor: theme.muted,
                  }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 12,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: option.destructive ? theme.destructiveSoft : theme.card,
                    }}
                  >
                    <Icon name={option.icon} size={18} color={ink} />
                  </View>
                  <Text style={[typeScale.label, { flex: 1, color: ink }]}>{option.label}</Text>
                </PressableScale>
              );
            })}
          </View>
        </Pressable>
      )}
    </SheetFrame>
  );
}

export interface ListOption {
  readonly value: string;
  readonly label: string;
  readonly hint?: string;
  /** A small leading picture, such as a flag. */
  readonly image?: string;
}

/**
 * A long list to choose one from, as a sheet with a search field at the top.
 *
 * For the lists chips cannot hold — currencies, time zones. The chosen row is inked and listed
 * first; `extra` turns a search that matches nothing into an option of its own, for a value the
 * built-in list does not carry (the server still has the final say on it).
 */
export function ListPicker({
  title,
  value,
  options,
  placeholder,
  extra,
  onChange,
  onClose,
}: {
  title: string;
  value: string | undefined;
  options: readonly ListOption[];
  placeholder: string;
  extra?: (query: string) => ListOption | null;
  onChange: (value: string) => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();
  const matches = options.filter(
    (option) =>
      !needle ||
      [option.value, option.label, option.hint ?? ''].some((field) =>
        field.toLowerCase().includes(needle),
      ),
  );
  const custom = needle && extra ? extra(query.trim()) : null;
  const rows = [
    ...(custom && !options.some((option) => option.value === custom.value) ? [custom] : []),
    ...matches.filter((option) => option.value === value),
    ...matches.filter((option) => option.value !== value),
  ];

  return (
    <SheetFrame onClose={onClose}>
      {(close) => (
        <Pressable
          onPress={(event) => event.stopPropagation()}
          style={{
            height: Math.round(height * 0.8),
            backgroundColor: theme.card,
            borderTopLeftRadius: radius.xl + 8,
            borderTopRightRadius: radius.xl + 8,
            paddingTop: spacing.sm,
            paddingHorizontal: spacing.md,
            gap: spacing.sm,
          }}
        >
          <View
            style={{
              alignSelf: 'center',
              width: 40,
              height: 4,
              borderRadius: 999,
              backgroundColor: theme.borderStrong,
            }}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text style={[typeScale.headline, { flex: 1, color: theme.foreground }]}>{title}</Text>
            <PressableScale
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={8}
              style={{
                width: 32,
                height: 32,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme.muted,
              }}
            >
              <Icon name="close" size={18} color={theme.foreground} />
            </PressableScale>
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.sm,
              minHeight: 44,
              borderRadius: radius.md,
              paddingHorizontal: 12,
              backgroundColor: theme.muted,
            }}
          >
            <Icon name="search" size={16} color={theme.mutedForeground} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={placeholder}
              placeholderTextColor={theme.placeholder}
              accessibilityLabel={placeholder}
              autoCorrect={false}
              autoCapitalize="none"
              style={[typeScale.body, { flex: 1, paddingVertical: 8, color: theme.foreground }]}
            />
          </View>
          <FlatList
            data={rows}
            keyExtractor={(option) => option.value}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: insets.bottom + spacing.md }}
            ListEmptyComponent={
              <Text
                style={[
                  typeScale.caption,
                  { color: theme.mutedForeground, textAlign: 'center', padding: spacing.lg },
                ]}
              >
                Nothing matches “{query.trim()}”
              </Text>
            }
            renderItem={({ item }) => {
              const selected = item.value === value;
              return (
                <PressableScale
                  onPress={() => {
                    onChange(item.value);
                    close();
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={item.hint ? `${item.label}, ${item.hint}` : item.label}
                  scaleTo={0.98}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.sm,
                    minHeight: 52,
                    paddingHorizontal: 12,
                    borderRadius: radius.md,
                    backgroundColor: selected ? theme.muted : 'transparent',
                  }}
                >
                  {item.image ? (
                    <Image
                      source={{ uri: item.image }}
                      style={{
                        width: 30,
                        height: 20,
                        borderRadius: 4,
                        backgroundColor: theme.muted,
                      }}
                      contentFit="cover"
                      cachePolicy="disk"
                      transition={120}
                      accessibilityIgnoresInvertColors
                    />
                  ) : null}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={[typeScale.label, { color: theme.foreground }]}>
                      {item.label}
                    </Text>
                    {item.hint ? (
                      <Text
                        numberOfLines={1}
                        style={[typeScale.caption, { color: theme.mutedForeground }]}
                      >
                        {item.hint}
                      </Text>
                    ) : null}
                  </View>
                  {selected ? <DuoTick /> : null}
                </PressableScale>
              );
            }}
          />
        </Pressable>
      )}
    </SheetFrame>
  );
}

/** Where a dropdown's control is on the screen, from `measureInWindow`. */
export interface Anchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DropdownOption {
  readonly label: string;
  /** A figure after the label, quiet: a count. */
  readonly hint?: string;
  readonly selected?: boolean;
  /** A leading icon, for an action row (New garage) among the choices. */
  readonly icon?: IconName;
  /** A small picture ahead of the label: a vehicle's thumb, a kind's emoji. */
  readonly lead?: ReactNode;
  /** The lead as drawn, not clipped to a circle: a vehicle's drawing is wider than it is tall. */
  readonly bareLead?: boolean;
  readonly onPress: () => void;
}

/** A dropdown row's height and the card's padding, so its height is known before it lays out. */
const DROP_ROW = 44;
const DROP_PAD = 6;

/**
 * A short list that drops from the control that opened it (the Vehicles tab's garage selector):
 * a floating card just under its anchor, at least as wide, the chosen row ticked. A tap outside
 * closes it. It unfolds from the anchor's corner; under reduce motion it simply appears.
 */
export function Dropdown({
  anchor,
  options,
  onClose,
}: {
  anchor: Anchor;
  options: readonly DropdownOption[];
  onClose: () => void;
}) {
  const theme = useTheme();
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { width: screen, height: screenHeight } = useWindowDimensions();
  const [open] = useState(() => new Animated.Value(reduce ? 1 : 0));
  useEffect(() => {
    if (reduce) return;
    // Snappy: a short ease, no spring to settle (user, 2026-12-01).
    const animation = Animated.timing(open, {
      toValue: 1,
      duration: 120,
      easing: ease.out,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [open, reduce]);

  // At least 232 wide, kept on screen: a control at the right pulls it back left.
  const width = Math.min(Math.max(anchor.width, 232), screen - spacing.lg * 2);
  const left = Math.max(spacing.lg, Math.min(anchor.x, screen - spacing.lg - width));
  // Under the control when the list fits there (or there is more room below), else over it;
  // a list taller than the room scrolls.
  const tall = options.length * (DROP_ROW + 2) - 2 + DROP_PAD * 2;
  const below = screenHeight - insets.bottom - spacing.lg - (anchor.y + anchor.height + 6);
  const above = anchor.y - 6 - insets.top - spacing.lg;
  const down = below >= tall || below >= above;
  const height = Math.min(tall, down ? below : above);
  const top = down ? anchor.y + anchor.height + 6 : anchor.y - 6 - height;
  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={StyleSheet.absoluteFill}
      />
      <Animated.View
        accessibilityViewIsModal
        style={[
          dropdownStyles.dropdown,
          { top, left, width, height, transformOrigin: down ? 'top left' : 'bottom left' },
          { backgroundColor: theme.popover },
          rimmed(theme),
          lift(theme),
          {
            opacity: open,
            transform: [
              {
                translateY: open.interpolate({
                  inputRange: [0, 1],
                  outputRange: [down ? -4 : 4, 0],
                }),
              },
              { scale: open.interpolate({ inputRange: [0, 1], outputRange: [0.98, 1] }) },
            ],
          },
        ]}
      >
        <ScrollView
          style={dropdownStyles.dropdownScroll}
          contentContainerStyle={dropdownStyles.dropdownList}
          showsVerticalScrollIndicator={tall > height}
        >
          {options.map((option, index) => (
            <Pressable
              key={index}
              onPress={option.onPress}
              accessibilityRole="button"
              accessibilityState={{ selected: Boolean(option.selected) }}
              accessibilityLabel={option.hint ? `${option.label}, ${option.hint}` : option.label}
              style={({ pressed }) => [
                dropdownStyles.dropdownRow,
                (pressed || option.selected) && { backgroundColor: theme.muted },
              ]}
            >
              {option.icon ? (
                <Icon name={option.icon} size={17} color={theme.mutedForeground} />
              ) : option.lead ? (
                <View
                  style={option.bareLead ? dropdownStyles.bareLead : dropdownStyles.dropdownLead}
                >
                  {option.lead}
                </View>
              ) : null}
              <Text
                numberOfLines={1}
                style={[
                  typeScale.label,
                  dropdownStyles.dropdownLabel,
                  { color: option.icon ? theme.mutedForeground : theme.foreground },
                ]}
              >
                {option.label}
              </Text>
              {option.hint ? (
                <Text
                  style={[figure, dropdownStyles.dropdownHint, { color: theme.mutedForeground }]}
                >
                  {option.hint}
                </Text>
              ) : null}
              {option.selected ? <DuoTick /> : null}
            </Pressable>
          ))}
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const dropdownStyles = StyleSheet.create({
  dropdown: { position: 'absolute', borderRadius: radius.xl },
  // Clipped to the card's round corners, so rows scrolling past them do not poke out.
  dropdownScroll: { borderRadius: radius.xl, overflow: 'hidden' },
  dropdownList: { padding: DROP_PAD, gap: 2 },
  dropdownLead: {
    width: 28,
    height: 28,
    borderRadius: 14,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bareLead: { minWidth: 28, alignItems: 'center', justifyContent: 'center' },
  dropdownRow: {
    height: DROP_ROW,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: radius.lg,
  },
  dropdownLabel: { flex: 1, minWidth: 0, fontWeight: '600' },
  dropdownHint: { fontSize: 12, lineHeight: 16, fontWeight: '500' },
});
