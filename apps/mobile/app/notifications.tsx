import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Notification } from '@vehicle-os/contracts';
import { notificationsQuery, queryKeys, unreadCountQuery } from '@vehicle-os/api-client/react';
import { dayBucket, shortAge } from '@vehicle-os/ui';
import { Group, groupSurface, SettingsHeader } from '@/components/settings-kit';
import { api } from '@/lib/api';
import { jobEmoji, NOTICE } from '@/lib/emoji';
import { readableComponent } from '@/lib/format';
import { Glyph, Segmented, type Tone } from '@/lib/instrument';
import { PressableScale, Rise } from '@/lib/motion';
import { noticeHref } from '@/lib/notice-route';
import { MenuSheet } from '@/lib/pickers';
import { figure, radius, spacing, typeScale, useTheme, leaf } from '@/lib/theme';
import { Skeleton } from '@/lib/ui';

const FILTERS = { limit: 50 };

function describe(notification: Notification): { emoji: string; label: string; tone: Tone } {
  const kind = NOTICE[notification.notificationType] ?? NOTICE.GARAGE_BRIEFING;
  const days = notification.payload.daysRemaining;
  const expired = typeof days === 'number' && days < 0;
  return {
    emoji: notification.notificationType.startsWith('MAINTENANCE')
      ? jobEmoji(notification.title)
      : kind.emoji,
    label: expired ? 'Expired' : kind.label,
    tone: expired ? 'destructive' : kind.tone,
  };
}

/**
 * Notifications, in the settings' own clothes: the way back, the title and one action — read
 * them all — then all or only the unread, and the notices by day, each day one soft card of slim
 * rows. A row is the notice's glyph on a quiet tile (a copper dot on it while unread), what it is
 * about with its age, and one line under it — its kind in the colour of how pressing it is, then
 * what it says. A press reads it and opens what it is about (lib/notice-route) — the paper, the
 * vehicle's Due, its Parts — and a recall in a sheet of its own; a long press only reads it.
 * Reading is optimistic: the dot goes under the thumb, and comes back only if the server refuses.
 */
export default function NotificationsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'all' | 'unread'>('all');
  const [recall, setRecall] = useState<Notification | null>(null);
  // Opened for one recall (Home's Check, a push): its sheet, once the list has it.
  const { open: asked } = useLocalSearchParams<{ open?: string }>();
  const [answered, setAnswered] = useState(false);

  const list = useQuery(notificationsQuery(api, FILTERS));
  const count = useQuery(unreadCountQuery(api));
  const unread = count.data?.unread ?? (list.data ?? []).filter((item) => !item.readAt).length;

  function markLocally(target: 'all' | string) {
    const listKey = queryKeys.notifications(FILTERS);
    const countKey = queryKeys.unreadCount();
    const previous = {
      list: queryClient.getQueryData<Notification[]>(listKey),
      count: queryClient.getQueryData<{ unread: number }>(countKey),
    };
    const now = new Date().toISOString();
    queryClient.setQueryData<Notification[]>(listKey, (items) =>
      items?.map((item) =>
        !item.readAt && (target === 'all' || item.id === target) ? { ...item, readAt: now } : item,
      ),
    );
    queryClient.setQueryData<{ unread: number }>(countKey, (current) =>
      current ? { unread: target === 'all' ? 0 : Math.max(0, current.unread - 1) } : current,
    );
    return () => {
      queryClient.setQueryData(listKey, previous.list);
      queryClient.setQueryData(countKey, previous.count);
    };
  }

  const settle = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });

  const markRead = useMutation({
    mutationFn: (id: string) => api.notifications.markRead(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] });
      return markLocally(id);
    },
    onError: (_error, _id, rollback) => rollback?.(),
    onSettled: settle,
  });
  const markAll = useMutation({
    mutationFn: () => api.notifications.markAllRead(),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ['notifications'] });
      return markLocally('all');
    },
    onError: (_error, _variables, rollback) => rollback?.(),
    onSettled: settle,
  });

  const all = list.data ?? [];
  useEffect(() => {
    if (answered || !asked || !list.data) return;
    setAnswered(true);
    const notice = list.data.find((item) => item.id === asked);
    if (notice) setRecall(notice);
  }, [answered, asked, list.data]);
  const shown = view === 'unread' ? all.filter((item) => !item.readAt) : all;
  const days: { title: string; items: Notification[] }[] = [];
  for (const item of shown) {
    const title = dayBucket(item.createdAt);
    if (days.at(-1)?.title !== title) days.push({ title, items: [] });
    days.at(-1)!.items.push(item);
  }

  const open = (notification: Notification) => {
    if (!notification.readAt) markRead.mutate(notification.id);
    if (notification.notificationType === 'RECALL') return setRecall(notification);
    const href = noticeHref(notification);
    if (href) router.push(href);
  };
  const read = (notification: Notification) => {
    markRead.mutate(notification.id);
  };

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      {/* Its own header, as the settings draw theirs: back, the title, and read-all beside it. */}
      <Stack.Screen options={{ headerShown: false }} />
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={list.isFetching && !list.isPending}
            onRefresh={() => {
              void list.refetch();
              void count.refetch();
            }}
            tintColor={theme.mutedForeground}
            progressViewOffset={insets.top}
          />
        }
        contentContainerStyle={[
          styles.page,
          {
            paddingTop: insets.top + spacing.sm,
            paddingBottom: Math.max(insets.bottom, spacing.md) + spacing.xl,
          },
        ]}
      >
        <SettingsHeader
          title="Notifications"
          trailing={
            unread > 0 ? (
              <PressableScale
                onPress={() => markAll.mutate()}
                accessibilityRole="button"
                accessibilityLabel={`Mark all ${unread} read`}
                hitSlop={6}
                scaleTo={0.94}
                style={[styles.readAll, groupSurface(theme)]}
              >
                <Ionicons name="checkmark-done" size={16} color={theme.foreground} />
                <Text style={[typeScale.label, { color: theme.foreground }]}>Read all</Text>
              </PressableScale>
            ) : null
          }
        />

        <Rise index={1}>
          <Segmented
            small
            value={view}
            options={[
              { value: 'all', label: 'All', said: `All, ${all.length}` },
              {
                value: 'unread',
                label: unread > 0 ? `Unread · ${unread}` : 'Unread',
                said: `Unread, ${unread}`,
              },
            ]}
            onChange={setView}
          />
        </Rise>

        {list.isPending ? (
          <Rise index={2}>
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Loading notifications"
              style={[styles.card, groupSurface(theme)]}
            >
              {Array.from({ length: 4 }, (_, index) => (
                <View key={index} style={styles.notice}>
                  <Skeleton width={38} height={38} radius={12} />
                  <View style={{ flex: 1, gap: 7 }}>
                    <Skeleton width="58%" height={13} />
                    <Skeleton width="82%" height={11} />
                  </View>
                </View>
              ))}
            </View>
          </Rise>
        ) : list.isError ? (
          <Quiet
            icon="cloud-offline-outline"
            title="Couldn’t load notifications"
            line={(list.error as Error).message}
            action="Try again"
            onAction={() => void list.refetch()}
          />
        ) : days.length === 0 ? (
          view === 'unread' && all.length > 0 ? (
            <Quiet
              icon="mail-open-outline"
              title="Nothing unread"
              line="Everything here has been seen."
              action={`Show all ${all.length}`}
              onAction={() => setView('all')}
            />
          ) : (
            <Quiet
              icon="notifications-outline"
              title="You’re all caught up"
              line="Due services, late tasks and expiring papers land here."
            />
          )
        ) : (
          days.map((day, place) => (
            <Group key={day.title} title={day.title} index={place + 2}>
              {day.items.map((item) => (
                <NoticeRow
                  key={item.id}
                  notification={item}
                  onOpen={() => open(item)}
                  onRead={() => read(item)}
                />
              ))}
            </Group>
          ))
        )}
      </ScrollView>
      {recall ? (
        <RecallSheet
          notice={recall}
          onVehicle={() => {
            if (recall.vehicleId) {
              router.push({ pathname: '/vehicle/[id]', params: { id: recall.vehicleId } });
            }
          }}
          onClose={() => setRecall(null)}
        />
      ) : null}
    </View>
  );
}

/**
 * A possible recall, short (user, 2026-12-01: "too much text"): what part, the campaign, the
 * problem in three lines and the fix in two; the full text is a tap away on NHTSA, where the VIN
 * says whether it applies.
 */
function RecallSheet({
  notice,
  onVehicle,
  onClose,
}: {
  notice: Notification;
  onVehicle: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const text = (key: string) =>
    typeof notice.payload[key] === 'string' ? (notice.payload[key] as string) : null;
  const campaign = text('campaign');
  const parts = [
    { label: 'Problem', value: text('summary'), lines: 3 },
    { label: 'Fix', value: text('remedy'), lines: 2 },
  ].filter((part): part is { label: string; value: string; lines: number } => Boolean(part.value));
  return (
    <MenuSheet
      title={readableComponent(text('component') ?? notice.title)}
      message={campaign ? `May apply · campaign ${campaign}` : 'May apply'}
      options={[
        {
          label: 'Check your VIN',
          icon: 'open-outline',
          onPress: () => void Linking.openURL('https://www.nhtsa.gov/recalls'),
        },
        ...(notice.vehicleId
          ? [{ label: 'Open the vehicle', icon: 'car-outline' as const, onPress: onVehicle }]
          : []),
      ]}
      onClose={onClose}
    >
      {parts.map((part) => (
        <View key={part.label} style={[styles.recallPart, { backgroundColor: theme.muted }]}>
          <Text style={[styles.recallLabel, { color: theme.mutedForeground }]}>{part.label}</Text>
          <Text numberOfLines={part.lines} style={[styles.recallText, { color: theme.foreground }]}>
            {part.value}
          </Text>
        </View>
      ))}
    </MenuSheet>
  );
}

/**
 * One notice, slim: its glyph on a quiet tile with a copper dot while unread, what it is about —
 * bold until read — and its age, then one line: its kind, coloured by how pressing it is, and what
 * it says. A press opens it; a long press, or a screen reader's action, only reads it.
 */
function NoticeRow({
  notification,
  onOpen,
  onRead,
}: {
  notification: Notification;
  onOpen: () => void;
  onRead: () => void;
}) {
  const theme = useTheme();
  const { emoji, label, tone } = describe(notification);
  const unread = !notification.readAt;
  const ink =
    tone === 'destructive'
      ? theme.destructive
      : tone === 'warning'
        ? theme.warning
        : tone === 'success'
          ? theme.success
          : theme.mutedForeground;
  // The tile wears how pressing it is, as the line's kind does.
  const wash =
    tone === 'destructive'
      ? theme.destructiveSoft
      : tone === 'warning'
        ? theme.warningSoft
        : tone === 'success'
          ? theme.successSoft
          : theme.muted;
  const leads = notification.notificationType === 'RECALL' || noticeHref(notification) !== null;

  return (
    <PressableScale
      onPress={onOpen}
      onLongPress={unread ? onRead : undefined}
      accessibilityRole="button"
      accessibilityLabel={`${unread ? 'Unread. ' : ''}${label}: ${notification.title}. ${notification.body}`}
      accessibilityHint={leads ? 'Opens it' : undefined}
      accessibilityActions={unread ? [{ name: 'read', label: 'Mark read' }] : undefined}
      onAccessibilityAction={unread ? onRead : undefined}
      scaleTo={0.99}
      style={styles.notice}
    >
      <View style={[styles.tile, { backgroundColor: wash }]}>
        <Glyph size={18}>{emoji}</Glyph>
        {unread ? (
          <View style={[styles.dot, { backgroundColor: theme.primary, borderColor: theme.card }]} />
        ) : null}
      </View>
      <View style={styles.words}>
        <View style={styles.top}>
          <Text
            numberOfLines={1}
            style={[
              styles.title,
              unread
                ? { color: theme.foreground, fontWeight: '600' }
                : { color: theme.mutedForeground, fontWeight: '500' },
            ]}
          >
            {notification.notificationType === 'RECALL' &&
            typeof notification.payload.component === 'string'
              ? readableComponent(notification.payload.component)
              : notification.title}
          </Text>
          <Text style={[figure, styles.age, { color: theme.mutedForeground }]}>
            {shortAge(notification.createdAt)}
          </Text>
        </View>
        <Text numberOfLines={2} style={[styles.line, { color: theme.mutedForeground }]}>
          {/* Its own weight: a nested Text is given the regular face unless it names one. */}
          <Text style={{ fontWeight: '600', color: ink }}>{label}</Text>
          {` · ${notification.body}`}
        </Text>
      </View>
      {leads ? <Ionicons name="chevron-forward" size={16} color={theme.mutedForeground} /> : null}
    </PressableScale>
  );
}

/** Nothing to show, said once, quietly: an icon in a soft circle, a line, and maybe a way on. */
function Quiet({
  icon,
  title,
  line,
  action,
  onAction,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  line: string;
  action?: string;
  onAction?: () => void;
}) {
  const theme = useTheme();
  return (
    <Rise index={2} style={styles.quiet}>
      <View style={[styles.quietMark, groupSurface(theme)]}>
        <Ionicons name={icon} size={26} color={theme.mutedForeground} />
      </View>
      <Text style={[typeScale.headline, { color: theme.foreground, textAlign: 'center' }]}>
        {title}
      </Text>
      <Text style={[typeScale.caption, { color: theme.mutedForeground, textAlign: 'center' }]}>
        {line}
      </Text>
      {action && onAction ? (
        <PressableScale
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={action}
          scaleTo={0.94}
          style={[styles.readAll, groupSurface(theme), { marginTop: spacing.xs }]}
        >
          <Text style={[typeScale.label, { color: theme.foreground }]}>{action}</Text>
        </PressableScale>
      ) : null}
    </Rise>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.lg, gap: spacing.lg + 2 },
  readAll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  card: { ...leaf('md'), borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 66,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
    paddingVertical: 12,
  },
  tile: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
  },
  words: { flex: 1, minWidth: 0, gap: 2 },
  top: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  title: { flex: 1, fontSize: 14.5, lineHeight: 20, letterSpacing: -0.1 },
  age: { fontSize: 11.5, lineHeight: 16, fontWeight: '500' },
  line: { fontSize: 12.5, lineHeight: 17 },
  recallPart: { gap: 4, padding: spacing.md, borderRadius: radius.lg },
  recallText: { fontSize: 14, lineHeight: 20 },
  recallLabel: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  quiet: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xxl * 2,
  },
  quietMark: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
});
