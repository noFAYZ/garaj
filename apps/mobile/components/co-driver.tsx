import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AI_ABILITIES,
  type AiAction,
  type AiAnswer,
  type AiAttachment,
  type AiChoice,
  type AiProposal,
  type Garage,
  type Vehicle,
} from '@vehicle-os/contracts';
import type { EventType } from '@vehicle-os/domain';
import { garagesQuery, vehiclesQuery } from '@vehicle-os/api-client/react';
import { composite, localDay } from '@vehicle-os/ui';
import { VehicleThumb } from '@/components/add-activity';
import { useDockSpace } from '@/components/dock';
import { GarajjMark } from '@/components/garajj-mark';
import { shapeAnswer, sourcesOf, type Row } from '@/lib/answer';
import { api } from '@/lib/api';
import { dialog } from '@/lib/dialog';
import { KindGlyph } from '@/lib/kind-art';
import { pickFile, pickPhoto, pickPhotos, readBase64, type PickedFile } from '@/lib/file-picker';
import { DATE_LOCALE, formatMoney, humanise, toMinorUnits } from '@/lib/format';
import { DuoTick, Glyph, Icon, type IconName } from '@/lib/instrument';
import { ease, PressableScale, useReduceMotion } from '@/lib/motion';
import { Dropdown, type Anchor } from '@/lib/pickers';
import { PlanBadge } from '@/lib/plan-kit';
import { applyProposal, needs } from '@/lib/proposals';
import { figure, radius, rimmed, spacing, typeScale, useTheme, type Theme } from '@/lib/theme';
import { Button } from '@/lib/ui';
import { showUpgrade, usePlan } from '@/lib/upgrade';
import { useUnitsFor } from '@/lib/vehicle-units';
import { useLocalQuery } from '@/lib/local-query';

type Answered = {
  readonly id: number;
  readonly role: 'driver';
  readonly answer: AiAnswer | null;
  readonly error?: string;
  /** What it answers, for a choice or a retry to ask again with. */
  readonly line: string;
  readonly files: readonly PickedFile[];
  readonly chosen?: string;
};
type Turn =
  | {
      readonly id: number;
      readonly role: 'you';
      readonly text: string;
      readonly files: readonly PickedFile[];
    }
  | { readonly id: number; readonly role: 'driver'; readonly pending: true }
  | Answered;

type Tint = 'primary' | 'warning' | 'info' | 'success';
const SOFT = {
  primary: 'primarySoft',
  warning: 'warningSoft',
  info: 'infoSoft',
  success: 'successSoft',
} as const satisfies Record<Tint, keyof Theme>;

/** Ways in: a question goes at once; a change starts the line for the person to finish. */
const STARTERS: readonly {
  emoji: string;
  title: string;
  hint: string;
  tint: Tint;
  send?: string;
  fill?: string;
  /** A kind whose drawing stands in for the emoji. */
  kind?: EventType;
}[] = [
  {
    emoji: '💸',
    kind: 'EXPENSE',
    title: 'This month’s spend',
    hint: 'Totals by vehicle',
    tint: 'primary',
    send: 'How much did I spend on each vehicle this month?',
  },
  {
    emoji: '🧰',
    kind: 'MAINTENANCE',
    title: 'What’s due?',
    hint: 'Services and papers',
    tint: 'warning',
    send: 'What needs attention?',
  },
  {
    emoji: '⛽',
    kind: 'FUEL',
    title: 'Log a fill-up',
    hint: 'Litres, cost, odometer',
    tint: 'info',
    fill: 'Filled up ',
  },
  {
    emoji: '🗓️',
    title: 'Set a reminder',
    hint: 'Once or repeating',
    tint: 'success',
    fill: 'Remind me to ',
  },
];

/** What the reader takes (AiAttachment), and how much of it: about 3 MB of file, four at once. */
const READABLE = new Set<string>(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const READ_LIMIT = 4_000_000;
const MAX_FILES = 4;
/** A file with no words: what to do with it is the reading. */
const FILE_ONLY = 'Read what I attached and log it.';

/**
 * Home's co-driver (user, 2026-12-01: "make it an input, and the same should expand into the
 * chat"). One text field lives in the dock, where the places were: it types like any field, and
 * focusing it grows the chat up out of the dock above it — the field stays where it is and is
 * the chat's own line, keyboard and all. So the bar gets two things from here: `field`, for the
 * dock's room, and `panel`, the chat, for the layer the dock stands in (it has to share the
 * dock's full-screen parent: Android takes no touch outside a view's parent).
 *
 * Every line goes to the same `/ai/ask` the web's console uses, with any photos or papers
 * attached and every kind of change allowed: questions are answered from the person's own
 * records (a breakdown as a table, the records it read under it), and a change comes back as a
 * ticket to approve — nothing is written until Approve (lib/proposals makes it real).
 */
export function useCoDriver(on: boolean): { field?: ReactNode; panel: ReactNode; open: boolean } {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reduce = useReduceMotion();
  const { height } = useWindowDimensions();
  const dockSpace = useDockSpace('end');
  const input = useRef<TextInputInstance>(null);
  const plus = useRef<ViewInstance>(null);
  const scroller = useRef<ScrollViewInstance>(null);
  const [open, setOpen] = useState(false);
  const [grow] = useState(() => new Animated.Value(0));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [line, setLine] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const [menu, setMenu] = useState<Anchor | null>(null);
  // How far the line has grown past one row, so the chat's foot rises with it.
  const [taller, setTaller] = useState(0);
  const next = useRef(0);
  // One line at a time, locked by a ref: Enter can fire twice before the next render.
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  // GarajjAI is a paid feature (user, 2026-12-02): on Free the bar is the way to the plans.
  const wall = usePlan().featureWall('ai.assistant', 'GarajjAI');

  // The chat grows up out of the dock and sinks back into it, briefly, on the JS driver (layout).
  const expand = () => {
    setOpen(true);
    if (reduce) return grow.setValue(1);
    Animated.timing(grow, {
      toValue: 1,
      duration: 200,
      easing: ease.out,
      useNativeDriver: false,
    }).start();
  };
  const collapse = () => {
    setMenu(null);
    input.current?.blur();
    Keyboard.dismiss();
    if (reduce) {
      grow.setValue(0);
      return setOpen(false);
    }
    Animated.timing(grow, {
      toValue: 0,
      duration: 160,
      easing: ease.in,
      useNativeDriver: false,
    }).start(({ finished }) => finished && setOpen(false));
  };
  // Back folds the chat into the bar before it leaves the screen.
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      collapse();
      return true;
    });
    return () => sub.remove();
  });

  const send = async (typed: string, attached: readonly PickedFile[] = files) => {
    const said = typed.trim();
    if ((said.length < 3 && attached.length === 0) || busy.current) return;
    busy.current = true;
    setPending(true);
    if (!open) expand();
    const question = said.length >= 3 ? said : FILE_ONLY;
    const you = next.current++;
    const reply = next.current++;
    setTurns((items) => [
      ...items,
      { id: you, role: 'you', text: said.length >= 3 ? said : '', files: attached },
      { id: reply, role: 'driver', pending: true },
    ]);
    setLine('');
    setFiles([]);
    const settle = (turn: Omit<Answered, 'id' | 'role'>) =>
      setTurns((items) =>
        items.map((item) => (item.id === reply ? { id: reply, role: 'driver', ...turn } : item)),
      );
    try {
      const attachments: AiAttachment[] = await Promise.all(
        attached.map(async (file) => ({
          mimeType: file.mimeType as AiAttachment['mimeType'],
          data: await readBase64(file.uri),
        })),
      );
      if (attachments.some((file) => file.data.length > READ_LIMIT))
        throw new Error('That file is too large to read — about 3 MB at most.');
      const answer = await api.ai.ask({
        question,
        allow: [...AI_ABILITIES],
        ...(attachments.length ? { attachments } : {}),
      });
      settle({ answer, line: question, files: attached });
    } catch (error) {
      settle({ answer: null, error: (error as Error).message, line: question, files: attached });
    } finally {
      busy.current = false;
      setPending(false);
    }
  };
  const choose = (turn: Answered, choice: AiChoice, label: string) => {
    setTurns((items) =>
      items.map((item) => (item.id === turn.id ? { ...turn, chosen: label } : item)),
    );
    void send(`${turn.line} (${choice.question} ${label})`, turn.files);
  };

  const attach = async (from: 'camera' | 'library' | 'file') => {
    setMenu(null);
    let picked: (PickedFile | null)[];
    try {
      picked =
        from === 'file'
          ? [await pickFile()]
          : from === 'camera'
            ? [await pickPhoto('camera', 0.6)]
            : await pickPhotos('library', MAX_FILES - files.length, 0.6);
    } catch (error) {
      dialog('Couldn’t attach that', error instanceof Error ? error.message : undefined);
      return;
    }
    const chosen = picked.filter((file): file is PickedFile => file !== null);
    const usable = chosen.filter((file) => READABLE.has(file.mimeType));
    if (usable.length < chosen.length)
      dialog('Photos and PDFs only', 'GarajjAI reads JPEG, PNG and WebP photos, and PDFs.');
    setFiles((items) => [...items, ...usable].slice(0, MAX_FILES));
  };
  const openMenu = () =>
    plus.current?.measureInWindow((x, y, w, h) => setMenu({ x, y, width: w, height: h }));

  if (!on) return { panel: null, open: false };
  const ready = (line.trim().length >= 3 || files.length > 0) && !pending;

  const field = (
    <View
      onLayout={(event) => setTaller(Math.max(0, event.nativeEvent.layout.height - FIELD))}
      style={[styles.field, { backgroundColor: theme.muted }]}
    >
      {open ? (
        <PressableScale
          ref={plus}
          onPress={openMenu}
          disabled={files.length >= MAX_FILES || pending}
          accessibilityRole="button"
          accessibilityLabel="Attach a photo or file"
          hitSlop={4}
          scaleTo={0.9}
          style={[styles.key, { backgroundColor: theme.cardRaised }]}
        >
          <Icon name="add" size={21} color={theme.foreground} />
        </PressableScale>
      ) : (
        <View style={styles.key}>
          <GarajjMark width={30} />
        </View>
      )}
      <TextInput
        ref={input}
        value={line}
        onChangeText={setLine}
        onFocus={() => {
          if (!wall) return expand();
          input.current?.blur();
          showUpgrade(wall);
        }}
        // One line on a 360pt phone: the mark beside it already says whose field it is.
        placeholder={files.length ? 'Add a note, or send' : 'Ask or log anything'}
        numberOfLines={wall ? 1 : undefined}
        placeholderTextColor={theme.placeholder}
        // It wraps and grows, six lines at most, then scrolls; Return starts a new line, the arrow
        // sends (as ChatGPT's and Claude's do).
        multiline
        maxLength={500}
        accessibilityLabel="Ask GarajjAI or log anything"
        accessibilityHint="Opens GarajjAI"
        style={[styles.input, { color: theme.foreground }]}
      />
      {open ? (
        <PressableScale
          onPress={() => void send(line)}
          disabled={!ready}
          accessibilityRole="button"
          accessibilityLabel="Send"
          scaleTo={0.9}
          style={[styles.key, { backgroundColor: ready ? theme.primary : 'transparent' }]}
        >
          {pending ? (
            <ActivityIndicator size="small" color={theme.mutedForeground} />
          ) : (
            <Icon
              name="arrow-up"
              size={18}
              color={ready ? theme.primaryForeground : theme.mutedForeground}
            />
          )}
        </PressableScale>
      ) : null}
      {/*
       * Free accounts: the plan it takes, stamped on the field's corner like a sticker on a lid —
       * off the line, so the placeholder keeps the whole width. A ring in the bar's own colour cuts
       * it out of the rim. Tapping anywhere on the field (this included) opens the upgrade.
       */}
      {wall && !open ? (
        <View
          pointerEvents="none"
          style={[styles.stamp, { backgroundColor: theme.popover }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <PlanBadge tier="PLUS" size="xs" />
        </View>
      ) : null}
    </View>
  );

  // Its foot just over the dock; its head grows from there to the top, and the keyboard (which
  // lifts the dock's layer) shortens it.
  const foot = dockSpace - spacing.sm + taller;
  const panel = open ? (
    <>
      <Animated.View
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim, opacity: grow }]}
      >
        <Pressable
          onPress={collapse}
          accessibilityRole="button"
          accessibilityLabel="Close GarajjAI"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <Animated.View
        style={[
          styles.panel,
          {
            bottom: foot,
            top: grow.interpolate({
              inputRange: [0, 1],
              outputRange: [height - foot, insets.top + spacing.sm],
            }),
            backgroundColor: theme.background,
          },
          rimmed(theme),
        ]}
      >
        <Animated.View style={[styles.inside, { opacity: grow }]}>
          <View style={styles.head}>
            <Avatar size={34} />
            <View style={styles.heading}>
              <Text style={[styles.title, { color: theme.foreground }]}>GarajjAI</Text>
              <View style={styles.status}>
                <View style={[styles.statusDot, { backgroundColor: theme.success }]} />
                <Text
                  numberOfLines={1}
                  style={[styles.statusText, { color: theme.mutedForeground }]}
                >
                  Saves only what you approve
                </Text>
              </View>
            </View>
            {turns.length > 0 ? (
              <PressableScale
                onPress={() => setTurns([])}
                disabled={pending}
                accessibilityRole="button"
                accessibilityLabel="New chat"
                hitSlop={6}
                scaleTo={0.9}
                style={[styles.round, { backgroundColor: theme.muted }]}
              >
                <Icon name="create-outline" size={17} color={theme.foreground} />
              </PressableScale>
            ) : null}
            <PressableScale
              onPress={collapse}
              accessibilityRole="button"
              accessibilityLabel="Close GarajjAI"
              hitSlop={6}
              scaleTo={0.9}
              style={[styles.round, { backgroundColor: theme.muted }]}
            >
              <Icon name="chevron-down" size={18} color={theme.foreground} />
            </PressableScale>
          </View>

          <ScrollView
            ref={scroller}
            style={styles.thread}
            contentContainerStyle={[styles.threadContent, turns.length === 0 && styles.empty]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: !reduce })}
          >
            {turns.length === 0 ? (
              <Welcome
                onPick={(starter) => {
                  if (starter.send) void send(starter.send, []);
                  else {
                    setLine(starter.fill ?? '');
                    input.current?.focus();
                  }
                }}
                onReceipt={() => void attach('camera')}
              />
            ) : null}
            {turns.map((turn) =>
              turn.role === 'you' ? (
                // Photos stand on their own over the words, as a messenger shows them.
                <View key={turn.id} style={styles.mine}>
                  {turn.files.length ? <Files files={turn.files} /> : null}
                  {turn.text ? (
                    <View style={[styles.bubble, styles.yours, { backgroundColor: theme.muted }]}>
                      <Text style={[styles.words, { color: theme.foreground }]}>{turn.text}</Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Reply key={turn.id}>
                  {'pending' in turn ? (
                    <Card>
                      <View style={styles.thinking}>
                        <ActivityIndicator size="small" color={theme.primary} />
                        <Text style={[styles.small, { color: theme.mutedForeground }]}>
                          Reading your records…
                        </Text>
                      </View>
                    </Card>
                  ) : !turn.answer ? (
                    <Card>
                      <View style={styles.failed}>
                        <Icon name="alert-circle" size={18} color={theme.destructive} />
                        <Text style={[styles.words, styles.grow, { color: theme.foreground }]}>
                          {turn.error}
                        </Text>
                      </View>
                      <PressableScale
                        onPress={() => void send(turn.line, turn.files)}
                        accessibilityRole="button"
                        accessibilityLabel="Try again"
                        scaleTo={0.96}
                        style={styles.retry}
                      >
                        <Icon name="refresh" size={15} color={theme.primary} />
                        <Text style={[typeScale.label, { color: theme.primary }]}>Try again</Text>
                      </PressableScale>
                    </Card>
                  ) : turn.answer.proposal ? (
                    <Ticket proposal={turn.answer.proposal} />
                  ) : (
                    <Answer
                      turn={turn}
                      answer={turn.answer}
                      onChoose={(choice, label) => choose(turn, choice, label)}
                    />
                  )}
                </Reply>
              ),
            )}
          </ScrollView>

          {/* What goes with the next line, over the dock's field. */}
          {files.length ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={[styles.trayRow, { borderColor: theme.hairline }]}
              contentContainerStyle={styles.tray}
              keyboardShouldPersistTaps="handled"
            >
              {files.map((file) => (
                <View key={file.uri}>
                  <Thumb file={file} size={56} />
                  <PressableScale
                    onPress={() => setFiles((items) => items.filter((item) => item !== file))}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${file.name}`}
                    hitSlop={8}
                    scaleTo={0.9}
                    style={[styles.unpin, { backgroundColor: theme.foreground }]}
                  >
                    <Icon name="close" size={12} color={theme.background} />
                  </PressableScale>
                </View>
              ))}
            </ScrollView>
          ) : null}
        </Animated.View>
      </Animated.View>
      {menu ? (
        <Dropdown
          anchor={menu}
          onClose={() => setMenu(null)}
          options={[
            { label: 'Take a photo', icon: 'camera-outline', onPress: () => void attach('camera') },
            {
              label: 'Photo library',
              icon: 'images-outline',
              onPress: () => void attach('library'),
            },
            { label: 'PDF or file', icon: 'document-outline', onPress: () => void attach('file') },
          ]}
        />
      ) : null}
    </>
  ) : null;

  return { field, panel, open };
}

/** The mark on a white round: the co-driver's face. */
function Avatar({ size }: { size: number }) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.avatar,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: theme.cardRaised },
        rimmed(theme),
      ]}
    >
      <GarajjMark width={size * 0.68} />
    </View>
  );
}

/**
 * Before the first line: the mark, one question, and the ways in as a bento of tinted cards —
 * each its own colour, art on a white tile, what it does and what it covers, an arrow where it
 * asks at once and a pencil where it starts the line — then a dashed card for a receipt photo.
 */
function Welcome({
  onPick,
  onReceipt,
}: {
  onPick: (starter: (typeof STARTERS)[number]) => void;
  onReceipt: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.welcome}>
      <GarajjMark width={56} />
      <Text style={[styles.welcomeTitle, { color: theme.foreground }]}>
        What can I do for your garage?
      </Text>
      <View style={styles.bento}>
        {STARTERS.map((starter) => (
          <PressableScale
            key={starter.title}
            onPress={() => onPick(starter)}
            accessibilityRole="button"
            accessibilityLabel={`${starter.title}, ${starter.hint}`}
            scaleTo={0.96}
            style={[styles.tile, { backgroundColor: theme[SOFT[starter.tint]] }]}
          >
            <View style={styles.tileTop}>
              <View
                style={[
                  styles.tileArt,
                  { backgroundColor: starter.kind ? undefined : theme.cardRaised },
                ]}
              >
                {starter.kind ? (
                  <KindGlyph type={starter.kind} size={36} />
                ) : (
                  <Glyph size={19}>{starter.emoji}</Glyph>
                )}
              </View>
              <View style={[styles.tileGo, { backgroundColor: theme.cardRaised }]}>
                <Icon
                  name={starter.send ? 'arrow-forward' : 'create-outline'}
                  size={13}
                  color={theme[starter.tint]}
                />
              </View>
            </View>
            <View>
              <Text numberOfLines={1} style={[styles.tileTitle, { color: theme.foreground }]}>
                {starter.title}
              </Text>
              <Text numberOfLines={1} style={[styles.tiny, { color: theme.mutedForeground }]}>
                {starter.hint}
              </Text>
            </View>
          </PressableScale>
        ))}
      </View>
      <PressableScale
        onPress={onReceipt}
        accessibilityRole="button"
        accessibilityLabel="Snap a receipt, and GarajjAI logs it"
        scaleTo={0.97}
        style={[styles.receipt, { borderColor: theme.borderStrong }]}
      >
        <View style={[styles.tileArt, { backgroundColor: theme.muted }]}>
          <Glyph size={19}>🧾</Glyph>
        </View>
        <View style={styles.grow}>
          <Text style={[styles.tileTitle, { color: theme.foreground }]}>Snap a receipt</Text>
          <Text numberOfLines={1} style={[styles.tiny, { color: theme.mutedForeground }]}>
            I’ll read it and fill the entry
          </Text>
        </View>
        <View style={[styles.tileGo, styles.camera, { backgroundColor: theme.primary }]}>
          <Icon name="camera" size={15} color={theme.primaryForeground} />
        </View>
      </PressableScale>
    </View>
  );
}

/** The co-driver's side of the thread: its face beside what it says. */
function Reply({ children }: { children: ReactNode }) {
  return (
    <View style={styles.reply}>
      <Avatar size={26} />
      <View style={styles.replyBody}>{children}</View>
    </View>
  );
}

/** A reply's white card. */
function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.cardRaised }, rimmed(theme)]}>
      {children}
    </View>
  );
}

/** Labels and their values, one per row, hairlines between: an answer's breakdown, a ticket's facts. */
function Table({ rows }: { rows: readonly (Row & { figure?: boolean })[] }) {
  const theme = useTheme();
  return (
    <View style={[styles.table, { backgroundColor: theme.muted }]}>
      {rows.map((row, index) => (
        <View
          key={`${row.label}-${index}`}
          style={[
            styles.row,
            index > 0 && {
              borderTopWidth: StyleSheet.hairlineWidth,
              borderColor: theme.borderStrong,
            },
          ]}
        >
          <Text numberOfLines={2} style={[styles.rowLabel, { color: theme.mutedForeground }]}>
            {row.label}
          </Text>
          <Text
            numberOfLines={2}
            style={[
              row.figure === false ? null : figure,
              styles.rowValue,
              { color: theme.foreground },
            ]}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** An answer: its prose and tables in the order written, any choice to tap, and what it read. */
function Answer({
  turn,
  answer,
  onChoose,
}: {
  turn: Answered;
  answer: AiAnswer;
  onChoose: (choice: AiChoice, label: string) => void;
}) {
  const theme = useTheme();
  const read = sourcesOf(answer.sources);
  const choices = answer.choices;
  return (
    <Card>
      {shapeAnswer(answer.answer).map((block, index) =>
        block.kind === 'text' ? (
          <Text key={index} style={[styles.words, { color: theme.foreground }]}>
            {block.text}
          </Text>
        ) : (
          <Table key={index} rows={block.rows} />
        ),
      )}
      {choices ? (
        <View style={[styles.table, { backgroundColor: theme.muted }]}>
          {choices.options.map((option, index) => {
            const picked = turn.chosen === option.label;
            return (
              <PressableScale
                key={option.label}
                onPress={() => onChoose(choices, option.label)}
                disabled={turn.chosen !== undefined}
                accessibilityRole="button"
                accessibilityLabel={
                  option.detail ? `${option.label}, ${option.detail}` : option.label
                }
                scaleTo={0.98}
                style={[
                  styles.option,
                  index > 0 && {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.borderStrong,
                  },
                  { opacity: turn.chosen && !picked ? 0.45 : 1 },
                ]}
              >
                <View style={styles.grow}>
                  <Text numberOfLines={1} style={[styles.optionLabel, { color: theme.foreground }]}>
                    {option.label}
                  </Text>
                  {option.detail ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.small, { color: theme.mutedForeground }]}
                    >
                      {option.detail}
                    </Text>
                  ) : null}
                </View>
                {picked ? (
                  <DuoTick size={18} />
                ) : (
                  <Icon name="chevron-forward" size={15} color={theme.mutedForeground} />
                )}
              </PressableScale>
            );
          })}
        </View>
      ) : null}
      {read.length ? (
        <View style={styles.sources}>
          <Icon name="layers-outline" size={12} color={theme.mutedForeground} />
          <Text numberOfLines={1} style={[styles.tiny, { color: theme.mutedForeground }]}>
            From your {read.join(' · ')}
          </Text>
        </View>
      ) : null}
    </Card>
  );
}

/** Attached photos as squares, a paper as a page with its name. */
function Files({ files }: { files: readonly PickedFile[] }) {
  return (
    <View style={styles.files}>
      {files.map((file) => (
        <Thumb key={file.uri} file={file} size={files.length > 1 ? 84 : 132} />
      ))}
    </View>
  );
}

function Thumb({ file, size }: { file: PickedFile; size: number }) {
  const theme = useTheme();
  if (file.mimeType.startsWith('image/'))
    return (
      <Image
        source={{ uri: file.uri }}
        accessibilityLabel={file.name}
        style={{ width: size, height: size, borderRadius: size > 80 ? radius.lg : radius.md }}
      />
    );
  return (
    <View
      accessible
      accessibilityLabel={file.name}
      style={[
        styles.page,
        { width: size, height: size, backgroundColor: theme.cardRaised },
        rimmed(theme),
      ]}
    >
      <Icon name="document-text" size={20} color={theme.primary} />
      <Text numberOfLines={1} style={[styles.tiny, { color: theme.mutedForeground }]}>
        {file.name.replace(/\.[a-z0-9]+$/i, '')}
      </Text>
    </View>
  );
}

/** What a proposal is, said by the badge in a ticket's corner; a removal draws a bin. */
const ACTION: Record<AiAction, { label: string; emoji?: string; removes?: true }> = {
  log_entry: { label: 'New entry' },
  edit_entry: { label: 'Edit entry' },
  delete_entry: { label: 'Delete entry', removes: true },
  plan: { label: 'Reminder', emoji: '🗓️' },
  add_vehicle: { label: 'New vehicle', emoji: '🚗' },
  edit_vehicle: { label: 'Edit vehicle', emoji: '🚗' },
  archive_vehicle: { label: 'Remove vehicle', removes: true },
  add_garage: { label: 'New garage', emoji: '🏠' },
  edit_garage: { label: 'Edit garage', emoji: '🏠' },
  delete_garage: { label: 'Delete garage', removes: true },
};

/**
 * A change GarajjAI proposes, as a compact ticket edged in a tinted rim: its art, what it is and —
 * pressed — the vehicle or garage it is for, in the head; what it is (New entry) as a badge the rim
 * swells into at the top-right corner; the facts it will write, one a line; its cost, at the
 * bottom right; Not now or Approve. Settled, it folds to one line — green when saved.
 */
function Ticket({ proposal }: { proposal: AiProposal }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const vehicles = useLocalQuery(vehiclesQuery(api)).data?.data ?? [];
  const garages = useLocalQuery(garagesQuery(api)).data ?? [];
  const wants = needs(proposal);
  const said = (key: string) =>
    typeof proposal.fields[key] === 'string' ? (proposal.fields[key] as string) : undefined;
  const [vehicleId, setVehicleId] = useState<string | undefined>(
    said('vehicle_id') ?? (vehicles.length === 1 ? vehicles[0]!.id : undefined),
  );
  const [garageId, setGarageId] = useState<string | undefined>(
    said('garage_id') ?? (garages.length === 1 ? garages[0]!.id : undefined),
  );
  const vehicle: Vehicle | null = vehicles.find((item) => item.id === vehicleId) ?? null;
  const garage: Garage | null = garages.find((item) => item.id === garageId) ?? null;
  const { currency } = useUnitsFor(vehicle ?? undefined);
  const [status, setStatus] = useState<'open' | 'saved' | 'cancelled'>('open');
  const [outcome, setOutcome] = useState<string | null>(null);
  // Which list is open: the vehicle (or garage) it is for, or the details to add.
  const [menu, setMenu] = useState<{ at: Anchor; list: 'for' | 'add' } | null>(null);
  const forLine = useRef<ViewInstance>(null);
  const addChip = useRef<ViewInstance>(null);
  // Details given or corrected here, over the line's own; undefined clears one.
  const [added, setAdded] = useState<Record<string, unknown>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const kind = ACTION[proposal.action];
  const entryKind = said('kind') as EventType | undefined;
  // A log wears its kind's drawing; any other change its own emoji.
  const art = kind.emoji ?? (entryKind ? null : '📝');
  const money = garage?.defaultCurrency ?? currency;
  // What approving writes: the line's fields — a log's day is today unless it said — and what
  // was added here.
  const final: AiProposal = {
    ...proposal,
    fields: {
      ...(proposal.action === 'log_entry' ? { date: localDay() } : {}),
      ...proposal.fields,
      ...added,
    },
  };
  const extras = (EXTRAS[proposal.action] ?? []).filter(
    (extra) => !extra.kinds || (entryKind !== undefined && extra.kinds.includes(entryKind)),
  );
  const empty = (key: string) => final.fields[key] === undefined || final.fields[key] === '';
  const missing = extras.filter((extra) => empty(extra.key) && extra.key !== editing);
  const unitOf = (key: string) =>
    key === 'amount'
      ? money
      : key === 'odometer' || key === 'every_distance'
        ? (vehicle?.odometerUnit.toLowerCase() ?? null)
        : key === 'quantity'
          ? entryKind === 'CHARGE'
            ? 'kWh'
            : 'L'
          : key === 'every_months'
            ? 'months'
            : null;
  const edit = (key: string) => {
    const value = final.fields[key];
    setDraft(value === undefined ? '' : String(value));
    setEditing(key);
  };
  const commit = () => {
    if (!editing) return;
    const number = extras.find((extra) => extra.key === editing)?.number;
    const raw = draft.trim();
    const value = number ? Number(raw.replace(/,/g, '')) : raw;
    const keep = raw !== '' && (!number || (Number.isFinite(value) && Number(value) >= 0));
    setAdded((now) => ({ ...now, [editing]: keep ? value : undefined }));
    setEditing(null);
  };

  const approve = useMutation({
    mutationFn: (change: AiProposal) => applyProposal(change, { vehicle, garage, currency: money }),
    onSuccess: (sentence) => {
      setOutcome(sentence);
      setStatus('saved');
      // Everything a change can touch: the garage, its vehicles, their logs and reminders.
      void queryClient.invalidateQueries();
    },
  });

  if (status !== 'open') {
    const saved = status === 'saved';
    return (
      <View
        style={[
          styles.folded,
          { backgroundColor: saved ? theme.successSoft : theme.cardRaised },
          !saved && rimmed(theme),
        ]}
      >
        {saved ? (
          <DuoTick size={20} />
        ) : (
          <Icon name="close-circle" size={18} color={theme.mutedForeground} />
        )}
        <Text style={[styles.small, styles.grow, { color: theme.foreground }]}>
          {saved ? outcome : 'Not now — nothing was changed.'}
        </Text>
      </View>
    );
  }

  const ready =
    wants === 'vehicle' ? vehicle !== null : wants === 'garage' ? garage !== null : true;
  const target =
    wants === 'garage'
      ? (garage?.name ?? null)
      : wants === 'vehicle'
        ? (vehicle?.displayName ?? null)
        : (vehicle?.displayName ?? garage?.name ?? null);
  // What it is for, to choose from in the head: only when there is more than one.
  const choices =
    wants === 'vehicle'
      ? vehicles.map((item) => ({
          id: item.id,
          label: item.displayName,
          lead: <VehicleThumb vehicle={item} logo={18} />,
        }))
      : wants === 'garage'
        ? garages.map((item) => ({ id: item.id, label: item.name, lead: undefined }))
        : [];
  const chosen = wants === 'garage' ? garageId : vehicleId;
  const choose = wants === 'garage' ? setGarageId : setVehicleId;
  // Its own name when it has one (Oil and filter change); its kind's when not (Fuel).
  const headline = said('title') ?? said('name') ?? (entryKind ? humanise(entryKind) : kind.label);
  // One a line: the day first, figures, then words (a place, a note); the cost apart, at the foot.
  const rank = (row: Fact) => (row.lead ? 0 : row.figure === false ? 2 : 1);
  const details = facts(final, money)
    .filter((row) => row.value !== headline)
    .sort((a, b) => rank(a) - rank(b));
  const cost = details.find((row) => row.label === 'Cost');
  const rows = details.filter((row) => row !== cost);
  const keyOf = (label: string) => extras.find((extra) => extra.label === label)?.key;
  const costKey = keyOf('Cost');
  const input = (key: string) => {
    const extra = extras.find((item) => item.key === key)!;
    return (
      <FactInput
        key={`edit-${key}`}
        label={extra.label}
        unit={unitOf(key)}
        number={extra.number === true}
        value={draft}
        onChange={setDraft}
        onDone={commit}
      />
    );
  };
  const ink = kind.removes ? theme.destructive : theme.primary;
  // The ink at 18%, made opaque: the rim and the badge it swells into, one colour with no seam.
  const tint = composite(`${ink}2E`, theme.cardRaised);
  return (
    <View style={[styles.ticket, { backgroundColor: theme.cardRaised, borderColor: tint }]}>
      <View style={styles.ticketHead}>
        <View style={[styles.art, { backgroundColor: art || kind.removes ? tint : undefined }]}>
          {kind.removes ? (
            <Icon name="trash-outline" size={17} color={ink} />
          ) : art ? (
            <Glyph size={19}>{art}</Glyph>
          ) : (
            <KindGlyph type={entryKind!} size={34} />
          )}
        </View>
        <View style={styles.grow}>
          <Text numberOfLines={2} style={[styles.headline, { color: theme.foreground }]}>
            {headline}
          </Text>
          {choices.length > 1 ? (
            <PressableScale
              ref={forLine}
              onPress={() =>
                forLine.current?.measureInWindow((x, y, width, height) =>
                  setMenu({ at: { x, y, width, height }, list: 'for' }),
                )
              }
              hitSlop={8}
              scaleTo={0.97}
              accessibilityRole="button"
              accessibilityLabel={`For: ${target ?? 'not chosen yet'}`}
              accessibilityHint={`Choose the ${wants}`}
              style={styles.forLine}
            >
              <Text
                numberOfLines={1}
                style={[styles.target, { color: target ? theme.mutedForeground : ink }]}
              >
                {target ?? `Choose a ${wants}`}
              </Text>
              <Icon name="chevron-down" size={13} color={target ? theme.mutedForeground : ink} />
            </PressableScale>
          ) : target ? (
            <Text numberOfLines={1} style={[styles.target, { color: theme.mutedForeground }]}>
              {target}
            </Text>
          ) : null}
        </View>
        {/* The rim swells into a tab at the corner; a fillet each side pours it back in. */}
        <View style={[styles.badge, { backgroundColor: tint }]}>
          <View style={[styles.fillet, styles.filletTop, { backgroundColor: tint }]}>
            <View style={[styles.scoop, { backgroundColor: theme.cardRaised }]} />
          </View>
          <View style={[styles.fillet, styles.filletSide, { backgroundColor: tint }]}>
            <View style={[styles.scoop, { backgroundColor: theme.cardRaised }]} />
          </View>
          <Text numberOfLines={1} style={[styles.badgeText, { color: ink }]}>
            {kind.label}
          </Text>
        </View>
      </View>

      {rows.length > 0 || missing.length > 0 || (editing && editing !== costKey) ? (
        <View style={styles.facts}>
          {rows.map((row, index) => {
            const key = keyOf(row.label);
            if (key && key === editing) return input(key);
            const line = (
              <>
                {row.date ? (
                  <DateLeaf date={row.date} tint={tint} ink={ink} />
                ) : (
                  <Icon
                    name={FACT_ICON[row.label] ?? 'ellipse-outline'}
                    size={15}
                    color={theme.mutedForeground}
                  />
                )}
                <Text numberOfLines={1} style={[styles.factValue, { color: theme.foreground }]}>
                  {row.value}
                  {row.hint ? (
                    <Text style={[styles.factHint, { color: theme.mutedForeground }]}>
                      {`  ${row.hint}`}
                    </Text>
                  ) : null}
                </Text>
              </>
            );
            const style = styles.fact;
            // One line each: the icon says what it is; a screen reader hears the label. One the
            // person can give is a button that opens it for typing.
            return key ? (
              <PressableScale
                key={`${row.label}-${index}`}
                onPress={() => edit(key)}
                accessibilityRole="button"
                accessibilityLabel={`${row.label}: ${row.value}`}
                accessibilityHint="Change it"
                scaleTo={0.98}
                style={style}
              >
                {line}
              </PressableScale>
            ) : (
              <View
                key={`${row.label}-${index}`}
                accessible
                accessibilityLabel={`${row.label}: ${row.value}${row.hint ? `, ${row.hint}` : ''}`}
                style={style}
              >
                {line}
              </View>
            );
          })}
          {/* A detail being added that the card does not show yet. */}
          {editing && editing !== costKey && !rows.some((row) => keyOf(row.label) === editing)
            ? input(editing)
            : null}
          {missing.length > 0 && !editing ? (
            <PressableScale
              ref={addChip}
              onPress={() =>
                addChip.current?.measureInWindow((x, y, width, height) =>
                  setMenu({ at: { x, y, width, height }, list: 'add' }),
                )
              }
              accessibilityRole="button"
              accessibilityLabel="Add a detail"
              accessibilityHint={missing.map((extra) => extra.name ?? extra.label).join(', ')}
              scaleTo={0.96}
              style={[styles.addChip, { borderColor: theme.borderStrong }]}
            >
              <Icon name="add" size={14} color={theme.primary} />
              <Text style={[styles.addText, { color: theme.primary }]}>Add</Text>
            </PressableScale>
          ) : null}
        </View>
      ) : null}

      {/* The cost, as a bill's total: at the foot, on the right, over the buttons. */}
      {editing && editing === costKey ? (
        input(editing)
      ) : cost ? (
        <PressableScale
          onPress={costKey ? () => edit(costKey) : undefined}
          disabled={!costKey}
          accessibilityRole={costKey ? 'button' : undefined}
          accessibilityLabel={`Cost: ${cost.value}`}
          accessibilityHint={costKey ? 'Change it' : undefined}
          scaleTo={0.98}
          style={[styles.total, { borderColor: theme.hairline }]}
        >
          <Text style={[styles.tiny, { color: theme.mutedForeground }]}>Cost</Text>
          <Text numberOfLines={1} style={[styles.totalValue, { color: theme.foreground }]}>
            {cost.value}
          </Text>
        </PressableScale>
      ) : null}

      {approve.isError ? (
        <Text accessibilityRole="alert" style={[styles.small, { color: theme.destructive }]}>
          {(approve.error as Error).message}
        </Text>
      ) : null}

      <View style={styles.actions}>
        <PressableScale
          onPress={() => setStatus('cancelled')}
          accessibilityRole="button"
          accessibilityLabel="Not now"
          scaleTo={0.96}
          style={styles.notNow}
        >
          <Text style={[typeScale.label, { color: theme.mutedForeground }]}>Not now</Text>
        </PressableScale>
        <View style={styles.grow}>
          <Button
            label={kind.removes ? 'Delete' : 'Approve'}
            icon={kind.removes ? 'trash-outline' : 'checkmark'}
            variant={kind.removes ? 'danger' : 'primary'}
            size="sm"
            pill
            disabled={!ready}
            loading={approve.isPending}
            onPress={() => approve.mutate(final)}
          />
        </View>
      </View>

      {menu ? (
        <Dropdown
          anchor={menu.at}
          options={
            menu.list === 'for'
              ? choices.map((option) => ({
                  label: option.label,
                  lead: option.lead,
                  selected: option.id === chosen,
                  onPress: () => {
                    choose(option.id);
                    setMenu(null);
                  },
                }))
              : missing.map((extra) => ({
                  label: extra.name ?? extra.label,
                  icon: FACT_ICON[extra.label],
                  onPress: () => {
                    setMenu(null);
                    setDraft('');
                    setEditing(extra.key);
                  },
                }))
          }
          onClose={() => setMenu(null)}
        />
      ) : null}
    </View>
  );
}

/** A detail being typed, in the fact's place: its icon in copper, the field, its unit. */
function FactInput({
  label,
  unit,
  number,
  value,
  onChange,
  onDone,
}: {
  label: string;
  unit: string | null;
  number: boolean;
  value: string;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.fact, styles.factInput, { backgroundColor: theme.muted }]}>
      <Icon name={FACT_ICON[label] ?? 'ellipse-outline'} size={15} color={theme.primary} />
      <TextInput
        autoFocus
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onDone}
        onBlur={onDone}
        placeholder={label}
        placeholderTextColor={theme.placeholder}
        keyboardType={number ? 'decimal-pad' : 'default'}
        returnKeyType="done"
        accessibilityLabel={label}
        style={[styles.factValue, styles.factField, { color: theme.foreground }]}
      />
      {unit ? <Text style={[styles.tiny, { color: theme.mutedForeground }]}>{unit}</Text> : null}
    </View>
  );
}

/** A detail the person can give a ticket before approving: its field, its fact's label. */
interface Extra {
  readonly key: string;
  readonly label: string;
  /** In the Add list, when the label alone would not say it. */
  readonly name?: string;
  readonly number?: true;
  /** Only for these kinds of entry (litres for a fill-up). */
  readonly kinds?: readonly EventType[];
}
const LOG_EXTRAS: readonly Extra[] = [
  { key: 'amount', label: 'Cost', number: true },
  { key: 'odometer', label: 'Odometer', number: true },
  { key: 'quantity', label: 'Quantity', number: true, kinds: ['FUEL', 'CHARGE'] },
  { key: 'place', label: 'Where', name: 'Place' },
  { key: 'notes', label: 'Note' },
];
const EXTRAS: Partial<Record<AiAction, readonly Extra[]>> = {
  log_entry: LOG_EXTRAS,
  // An edit cannot change the litres: they live in the entry's note.
  edit_entry: LOG_EXTRAS.filter((extra) => extra.key !== 'quantity'),
  plan: [
    { key: 'every_months', label: 'Every', name: 'Repeat every few months', number: true },
    { key: 'every_distance', label: 'Or every', name: 'Repeat every distance', number: true },
  ],
};

/** A ticket's fact: a day leads, with its date after a friendly name for it. */
type Fact = Row & { figure?: boolean; hint?: string; lead?: true; date?: Date };

/** A day as a calendar leaf: the month on a band in the ticket's tint, the day under it. */
function DateLeaf({ date, tint, ink }: { date: Date; tint: string; ink: string }) {
  const theme = useTheme();
  return (
    <View style={[styles.leaf, { borderColor: tint, backgroundColor: theme.cardRaised }]}>
      <Text
        allowFontScaling={false}
        style={[styles.leafMonth, { backgroundColor: tint, color: ink }]}
      >
        {date.toLocaleDateString(DATE_LOCALE, { month: 'short' }).toUpperCase()}
      </Text>
      <Text allowFontScaling={false} style={[styles.leafDay, { color: theme.foreground }]}>
        {date.getDate()}
      </Text>
    </View>
  );
}

/** Each fact's icon, by its label in `facts`. */
const FACT_ICON: Record<string, IconName> = {
  Title: 'text-outline',
  Name: 'pricetag-outline',
  Vehicle: 'car-sport-outline',
  When: 'calendar-clear-outline',
  Due: 'alarm-outline',
  Cost: 'wallet-outline',
  Quantity: 'water-outline',
  Odometer: 'speedometer-outline',
  Where: 'location-outline',
  Route: 'navigate-outline',
  Distance: 'map-outline',
  Every: 'repeat-outline',
  'Or every': 'repeat-outline',
  Plate: 'card-outline',
  Paid: 'cash-outline',
  Currency: 'cash-outline',
  Note: 'document-text-outline',
};

/** The facts worth a glance before approving: a label and its value, eight at most. */
function facts(proposal: AiProposal, currency: string): Fact[] {
  const f = proposal.fields;
  const s = (key: string) => (typeof f[key] === 'string' && f[key] ? String(f[key]) : null);
  const n = (key: string) => (typeof f[key] === 'number' ? Number(f[key]) : null);
  // A day as a person says it — Yesterday, Today, Tomorrow — with the date after; further off,
  // the date with its weekday, and the year only when it is not this one.
  // A day in full: its weekday, then the date with its year; the leaf beside it shows the rest.
  const day = (value: string) => {
    const date = new Date(`${value}T12:00:00`);
    return {
      value: date.toLocaleDateString(DATE_LOCALE, { weekday: 'long' }),
      hint: date.toLocaleDateString(DATE_LOCALE, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
      date,
    };
  };
  const amount = n('amount');
  const money = s('currency') ?? currency;
  const price = n('purchase_price');
  const paidIn = s('purchase_currency') ?? currency;
  const list: (Fact | null)[] = [
    s('title') ? { label: 'Title', value: s('title')!, figure: false } : null,
    s('name') ? { label: 'Name', value: s('name')!, figure: false } : null,
    s('make') || s('model')
      ? {
          label: 'Vehicle',
          value: [n('year'), s('make'), s('model')].filter(Boolean).join(' '),
          figure: false,
        }
      : null,
    s('date') ? { label: 'When', lead: true, ...day(s('date')!) } : null,
    s('due_date') ? { label: 'Due', lead: true, ...day(s('due_date')!) } : null,
    amount !== null
      ? {
          label: 'Cost',
          value: formatMoney({ amountMinor: toMinorUnits(amount, money), currency: money }),
        }
      : null,
    n('quantity') !== null
      ? {
          label: 'Quantity',
          value: `${n('quantity')} ${s('quantity_unit') === 'KWH' ? 'kWh' : (s('quantity_unit') ?? 'L')}`,
        }
      : null,
    n('odometer') !== null ? { label: 'Odometer', value: n('odometer')!.toLocaleString() } : null,
    s('place') ? { label: 'Where', value: s('place')!, figure: false } : null,
    s('trip_from') || s('trip_to')
      ? {
          label: 'Route',
          value: `${s('trip_from') ?? '…'} → ${s('trip_to') ?? '…'}`,
          figure: false,
        }
      : null,
    n('trip_distance') !== null
      ? { label: 'Distance', value: n('trip_distance')!.toLocaleString() }
      : null,
    n('every_months') !== null ? { label: 'Every', value: `${n('every_months')} months` } : null,
    n('every_distance') !== null
      ? { label: 'Or every', value: n('every_distance')!.toLocaleString() }
      : null,
    s('registration') ? { label: 'Plate', value: s('registration')! } : null,
    price !== null
      ? {
          label: 'Paid',
          value: formatMoney({ amountMinor: toMinorUnits(price, paidIn), currency: paidIn }),
        }
      : null,
    s('currency') && amount === null ? { label: 'Currency', value: s('currency')! } : null,
    s('notes') ? { label: 'Note', value: s('notes')!, figure: false } : null,
  ];
  return list.filter((row): row is Fact => row !== null).slice(0, 8);
}

const PAD = 14;
/** The chat's line at one row; it grows from here. */
/** The field's height on the dock's 62pt row, 3pt of the bar showing above and below it. */
const FIELD = 56;
/** The round keys either side of the line: attach, the mark, send. */
const KEY = 40;
/** A ticket's padding, and the curve its badge and the badge's fillets take. */
const TICKET = 12;
const FILLET = 10;

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  // The buttons keep to the foot as the line grows over them.
  // Its foot on the field's top edge, a little past its round corner; tilted as a stamp lands.
  stamp: {
    position: 'absolute',
    top: -6,
    right: 14,
    padding: 2,
    borderRadius: 999,
    transform: [{ rotate: '-4deg' }],
  },
  field: {
    flex: 1,
    minHeight: FIELD,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: (FIELD - KEY) / 2,
    borderRadius: FIELD / 2,
  },
  key: {
    width: KEY,
    height: KEY,
    borderRadius: KEY / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: KEY,
    maxHeight: KEY + 22 * 5,
    fontSize: 16,
    lineHeight: 22,
    paddingTop: 9,
    paddingBottom: 9,
    paddingHorizontal: 4,
    textAlignVertical: 'top',
  },
  panel: {
    position: 'absolute',
    left: spacing.sm,
    right: spacing.sm,
    borderRadius: 28,
    overflow: 'hidden',
  },
  inside: { flex: 1, padding: spacing.sm },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 6,
    paddingTop: 4,
    paddingBottom: 10,
  },
  heading: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, lineHeight: 20, fontWeight: '700', letterSpacing: -0.35 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { flexShrink: 1, fontSize: 11.5, lineHeight: 15, fontWeight: '500' },
  round: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thread: { flex: 1 },
  threadContent: { gap: 10, paddingHorizontal: 2, paddingBottom: spacing.sm },
  empty: { flexGrow: 1, justifyContent: 'flex-end' },
  welcome: { alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  welcomeTitle: {
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.4,
    textAlign: 'center',
    marginTop: 4,
    marginBottom: spacing.sm,
  },
  bento: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 8,
    alignSelf: 'stretch',
  },
  tile: {
    width: '48.9%',
    height: 104,
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: radius.xl,
  },
  tileTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  tileArt: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileGo: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: { fontSize: 14.5, lineHeight: 19, fontWeight: '700', letterSpacing: -0.2 },
  receipt: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 2,
    padding: 10,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderStyle: 'dashed',
  },
  camera: { width: 34, height: 34, borderRadius: 17 },
  bubble: { maxWidth: '84%', paddingHorizontal: PAD, paddingVertical: 9, borderRadius: 18 },
  yours: { borderBottomRightRadius: 6 },
  mine: { alignItems: 'flex-end', gap: 4 },
  words: { fontSize: 15, lineHeight: 21 },
  small: { fontSize: 13, lineHeight: 18 },
  tiny: { fontSize: 11.5, lineHeight: 15, fontWeight: '500' },
  grow: { flex: 1, minWidth: 0 },
  reply: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  replyBody: { flex: 1, minWidth: 0 },
  card: { gap: 10, padding: 12, borderRadius: 18, borderTopLeftRadius: 6 },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  failed: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  retry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 2,
  },
  table: { borderRadius: radius.md, paddingHorizontal: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 38, paddingVertical: 8 },
  rowLabel: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 17, fontWeight: '500' },
  rowValue: {
    flexShrink: 0,
    maxWidth: '62%',
    textAlign: 'right',
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
    paddingVertical: 7,
  },
  optionLabel: { fontSize: 14, lineHeight: 18, fontWeight: '600' },
  sources: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  files: {
    maxWidth: '84%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    justifyContent: 'flex-end',
  },
  page: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    borderRadius: radius.md,
  },
  ticket: {
    gap: 10,
    padding: TICKET,
    borderRadius: 18,
    borderTopLeftRadius: 6,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  ticketHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  art: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  headline: { fontSize: 15.5, lineHeight: 20, fontWeight: '700', letterSpacing: -0.3 },
  forLine: { flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-start' },
  target: { flexShrink: 1, fontSize: 13, lineHeight: 17, fontWeight: '500' },
  // Flush with the rim's inside edge at the corner: the card's padding, given back.
  badge: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    height: 24,
    paddingHorizontal: 10,
    marginTop: -TICKET,
    marginRight: -TICKET,
    borderBottomLeftRadius: FILLET,
  },
  badgeText: { fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.2 },
  // A concave corner: the tint in a square, a round of the card scooped out of all but its corner.
  fillet: { position: 'absolute', width: FILLET, height: FILLET, overflow: 'hidden' },
  filletTop: { top: 0, left: -FILLET },
  filletSide: { top: '100%', right: 0 },
  scoop: {
    position: 'absolute',
    left: -FILLET,
    top: 0,
    width: FILLET * 2,
    height: FILLET * 2,
    borderRadius: FILLET,
  },
  facts: { gap: 9 },
  fact: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  total: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  totalValue: {
    flexShrink: 1,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.3,
    fontVariant: ['tabular-nums'],
  },
  leaf: {
    width: 30,
    height: 32,
    alignItems: 'stretch',
    borderWidth: 1,
    borderRadius: 8,
    overflow: 'hidden',
  },
  leafMonth: {
    height: 12,
    fontSize: 8,
    lineHeight: 12,
    fontWeight: '800',
    letterSpacing: 0.2,
    textAlign: 'center',
    includeFontPadding: false,
  },
  leafDay: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'center',
    includeFontPadding: false,
  },
  factHint: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  factInput: { height: 38, paddingHorizontal: 10, borderRadius: radius.md },
  factField: { flex: 1, height: 38, paddingVertical: 0 },
  addChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 26,
    paddingLeft: 7,
    paddingRight: 10,
    borderRadius: 13,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addText: { fontSize: 12.5, lineHeight: 16, fontWeight: '600' },
  // The body face with even digits, as the card's other words.
  factValue: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  notNow: { height: 38, justifyContent: 'center', paddingHorizontal: 8 },
  folded: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    borderTopLeftRadius: 6,
  },
  trayRow: {
    flexGrow: 0,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginHorizontal: -spacing.sm,
  },
  tray: { gap: 8, paddingTop: 10, paddingBottom: 2, paddingHorizontal: spacing.md },
  unpin: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
