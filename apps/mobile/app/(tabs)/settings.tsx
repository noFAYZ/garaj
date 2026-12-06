import Constants from 'expo-constants';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  AppState,
  Image as Picture,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { garagesQuery, unreadCountQuery } from '@vehicle-os/api-client/react';
import type { PlanState, UserProfile } from '@vehicle-os/contracts';
import { PLAN_RANK, PLAN_TIERS } from '@vehicle-os/domain';
import logoTextLight from '@/assets/logo-text-light.png';
import logoText from '@/assets/logo-text.png';
import { useDockSpace } from '@/components/dock';
import {
  askToSignOut,
  Flag,
  Group,
  groupSurface,
  Row,
  SettingsHeader,
  useProfileUpdate,
  useSignOut,
} from '@/components/settings-kit';
import { api, useSession } from '@/lib/api';
import { setAppearance, useAppearance } from '@/lib/appearance';
import { setDockStyle, useDockStyle } from '@/lib/dock-style';
import { useFuelChoice } from '@/lib/fuel-prices';
import { LegalLinks } from '@/lib/legal';
import { Segmented, Icon } from '@/lib/instrument';
import { deviceTimeZone } from '@/lib/locale-options';
import { PressableScale, Rise, useNow } from '@/lib/motion';
import { pendingCount } from '@/lib/offline';
import { PlanBadge } from '@/lib/plan-kit';
import { usePlan } from '@/lib/upgrade';
import { useProfile } from '@/lib/vehicle-units';
import { figure, spacing, useTheme, leaf } from '@/lib/theme';
import { Face, Skeleton } from '@/lib/ui';
import { DATE_LOCALE, plural, shortDate } from '@/lib/format';
import { useLocalQuery } from '@/lib/local-query';

/** The zone's own clock, as the phone keeps it; a zone it does not know gives no time. */
function clockIn(zone: string, now: Date): string | null {
  try {
    return new Intl.DateTimeFormat(DATE_LOCALE, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: zone,
    }).format(now);
  } catch {
    return null;
  }
}

/**
 * Settings, laid out as a soft list on the white page: the way back and the title; you, as one card
 * that opens the account; then the groups under quiet names — the account's plan and
 * notifications, the preferences every record is read in (the units switched where they are), your
 * data and this phone — each row a line icon, a word and its value; and on its own card at the
 * foot, the way out, which asks first and says what an unsent entry would cost.
 */
export default function SettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dockSpace = useDockSpace();
  const now = useNow();

  const profile = useProfile();
  const garages = useLocalQuery(garagesQuery(api));
  const unread = useLocalQuery({ ...unreadCountQuery(api), staleTime: 60_000 });
  const { data: planState, plan } = usePlan();
  const update = useProfileUpdate();
  const fuel = useFuelChoice();
  const { leave, leaving } = useSignOut();
  const appearance = useAppearance();
  const dockStyle = useDockStyle();
  const [pending, setPending] = useState<number | null>(null);
  // The server ended the session: entries still save here, and wait for a sign-in to go out.
  const expired = useSession().ended === 'expired';
  const [pulling, setPulling] = useState(false);

  // Read again whenever the screen comes back into view: a branch may have just sent the queue.
  useFocusEffect(
    useCallback(() => {
      void pendingCount().then(setPending);
    }, []),
  );

  // Back from paying in the browser is exactly when the plan changes; ask again then.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void plan.refetch();
    });
    return () => subscription.remove();
  }, [plan]);

  const refresh = () => {
    setPulling(true);
    void Promise.allSettled([
      profile.refetch(),
      plan.refetch(),
      garages.refetch(),
      unread.refetch(),
      pendingCount().then(setPending),
    ]).finally(() => setPulling(false));
  };

  const me = profile.data;
  const garageCount = garages.data?.length;
  const city = me?.timezone.split('/').at(-1)?.replaceAll('_', ' ');
  const time = me ? clockIn(me.timezone, now) : null;
  const phone = deviceTimeZone();
  // The phone is somewhere the account is not: worth a look, not an alarm.
  const elsewhere = Boolean(me && phone && phone !== me.timezone);

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={pulling}
            onRefresh={refresh}
            tintColor={theme.mutedForeground}
            progressViewOffset={insets.top}
          />
        }
        contentContainerStyle={[
          styles.page,
          { paddingTop: insets.top + spacing.sm, paddingBottom: dockSpace },
        ]}
      >
        <SettingsHeader title="Settings" />

        <Rise index={1}>
          <You
            me={me}
            loading={profile.isPending}
            onPress={() => router.push('/settings/account')}
          />
        </Rise>

        <Group title="Account" index={2}>
          <PlanRow
            state={planState}
            failed={plan.isError && !planState}
            onPress={() =>
              plan.isError && !planState ? void plan.refetch() : router.push('/settings/plan')
            }
          />
          <Row
            icon="notifications-outline"
            label="Notifications"
            badge={unread.data?.unread ?? 0}
            onPress={() => router.push('/notifications')}
          />
        </Group>

        <Group title="Preferences" index={3}>
          {/* Kept on this phone, not the account: a dark screen at night is about where you are. */}
          <Row icon="contrast-outline" label="Appearance">
            <View style={styles.volume}>
              <Segmented
                small
                value={appearance}
                options={[
                  { value: 'system', label: 'Auto', said: 'Match the phone' },
                  { value: 'light', label: 'Light', said: 'Light' },
                  { value: 'dark', label: 'Dark', said: 'Dark' },
                ]}
                onChange={setAppearance}
              />
            </View>
          </Row>
          {/* Home's bottom bar: the places, or a line to the co-driver beside the key. */}
          <Row icon="sparkles-outline" label="Bar">
            <View style={styles.volume}>
              <Segmented
                small
                value={dockStyle}
                options={[
                  { value: 'tabs', label: 'Tabs', said: 'Garage and Vehicles' },
                  { value: 'assistant', label: 'GarajjAI', said: 'A line to GarajjAI' },
                ]}
                onChange={setDockStyle}
              />
            </View>
          </Row>
          <Row icon="speedometer-outline" label="Distance">
            {me ? (
              <View style={styles.distance}>
                <Segmented
                  small
                  value={me.distanceUnit}
                  options={[
                    { value: 'KM', label: 'km', said: 'Kilometres' },
                    { value: 'MI', label: 'mi', said: 'Miles' },
                  ]}
                  onChange={(distanceUnit) => update.mutate({ distanceUnit })}
                />
              </View>
            ) : (
              <Skeleton width={104} height={38} radius={999} />
            )}
          </Row>
          <Row icon="water-outline" label="Volume">
            {me ? (
              <View style={styles.volume}>
                <Segmented
                  small
                  value={me.volumeUnit}
                  options={[
                    { value: 'LITER', label: 'L', said: 'Litres' },
                    { value: 'US_GALLON', label: 'US gal', said: 'US gallons' },
                    { value: 'IMP_GALLON', label: 'UK gal', said: 'UK gallons' },
                  ]}
                  onChange={(volumeUnit) => update.mutate({ volumeUnit })}
                />
              </View>
            ) : (
              <Skeleton width={176} height={38} radius={999} />
            )}
          </Row>
          <Row
            icon="cash-outline"
            label="Currency"
            value={me?.defaultCurrency}
            mono
            onPress={() => router.push('/settings/currency')}
          >
            {me ? <Flag currency={me.defaultCurrency} /> : null}
          </Row>
          <Row
            icon="time-outline"
            label="Time zone"
            value={city ? `${city}${time ? ` · ${time}` : ''}` : undefined}
            tone={elsewhere ? 'warning' : undefined}
            onPress={() => router.push('/settings/timezone')}
          />
          <Row
            icon="flame-outline"
            label="Fuel prices"
            value={fuel.country ?? 'Off'}
            mono
            onPress={() => router.push('/settings/fuel')}
          >
            {fuel.country ? <Flag currency={fuel.country} /> : null}
          </Row>
        </Group>

        <Group title="Data & device" index={4}>
          <Row
            icon="folder-open-outline"
            label="Your data"
            value={garageCount === undefined ? undefined : plural(garageCount, 'garage')}
            onPress={() => router.push('/settings/data')}
          />
          <Row
            icon={
              expired
                ? 'cloud-offline-outline'
                : pending
                  ? 'cloud-upload-outline'
                  : 'cloud-done-outline'
            }
            label="This phone"
            value={
              expired
                ? 'Sign in to back up'
                : pending === null
                  ? undefined
                  : pending === 0
                    ? 'All sent'
                    : `${pending} waiting`
            }
            tone={
              expired
                ? 'warning'
                : pending === null
                  ? undefined
                  : pending === 0
                    ? 'success'
                    : 'warning'
            }
            onPress={() => router.push('/settings/device')}
          />
        </Group>

        <Group index={5}>
          <Row
            icon="log-out-outline"
            label={leaving ? 'Signing out…' : 'Sign out'}
            chevron={false}
            onPress={() => void askToSignOut(leave)}
          />
        </Group>

        <Rise index={6} style={styles.footer}>
          <Picture
            source={theme.dark ? logoTextLight : logoText}
            style={styles.footerMark}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <Text
            style={[figure, styles.version, { color: theme.mutedForeground }]}
            accessibilityLabel={`Garajj version ${Constants.expoConfig?.version ?? ''}`}
          >
            v{Constants.expoConfig?.version}
          </Text>
          <LegalLinks pages={['privacy', 'terms', 'support']} />
        </Rise>
      </ScrollView>
    </View>
  );
}

/** You, as one card: the face, the name, the email, and the way into the account. */
function You({
  me,
  loading,
  onPress,
}: {
  me: UserProfile | undefined;
  loading: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      onPress={() => {
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={me ? `${me.name || 'Signed in'}, ${me.email}` : 'Account, loading'}
      accessibilityHint="Opens your account"
      scaleTo={0.985}
      style={[styles.you, groupSurface(theme)]}
    >
      <Face user={me} size={46} />
      <View style={styles.who}>
        {loading ? (
          <View style={{ gap: 7 }}>
            <Skeleton width={130} height={15} />
            <Skeleton width={170} height={11} />
          </View>
        ) : (
          <>
            <Text numberOfLines={1} style={[styles.name, { color: theme.foreground }]}>
              {me?.name || 'Signed in'}
            </Text>
            <Text numberOfLines={1} style={[styles.email, { color: theme.mutedForeground }]}>
              {me?.email ?? ''}
            </Text>
          </>
        )}
      </View>
      <Icon name="chevron-forward" size={16} color={theme.borderStrong} />
    </PressableScale>
  );
}

/**
 * The plan's row: its badge, or the one thing worth a colour — a payment that failed, a plan
 * running out, or, full on Free, the copper way up.
 */
function PlanRow({
  state,
  failed,
  onPress,
}: {
  state: PlanState | undefined;
  failed: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  if (!state) {
    return (
      <Row
        icon={failed ? 'refresh' : 'diamond-outline'}
        label="Plan & billing"
        value={failed ? 'Retry' : undefined}
        onPress={onPress}
      />
    );
  }
  const full =
    (state.usage.vehicles >= state.limits.vehicles ||
      state.usage.garages >= state.limits.garages) &&
    PLAN_TIERS.some((tier) => PLAN_RANK[tier] > PLAN_RANK[state.plan]);
  const alert =
    state.status === 'PAST_DUE'
      ? { tone: 'destructive' as const, label: 'Payment failed' }
      : state.cancelAtPeriodEnd && state.currentPeriodEnd
        ? { tone: 'warning' as const, label: `Ends ${shortDate(state.currentPeriodEnd)}` }
        : null;
  const upgrade = !alert && full && state.plan === 'FREE';
  return (
    <Row
      icon="diamond-outline"
      label="Plan & billing"
      value={alert?.label}
      tone={alert?.tone}
      onPress={onPress}
    >
      {!alert ? <PlanBadge tier={state.plan} /> : null}
      {upgrade ? (
        <View style={[styles.upgrade, { backgroundColor: theme.primary }]}>
          <Text style={[styles.upgradeText, { color: theme.primaryForeground }]}>Upgrade</Text>
        </View>
      ) : null}
    </Row>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.lg, gap: spacing.lg + 2 },

  you: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    ...leaf('md'),
    borderWidth: StyleSheet.hairlineWidth,
  },
  who: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, lineHeight: 21, fontWeight: '600', letterSpacing: -0.2 },
  email: { fontSize: 12.5, lineHeight: 17 },

  distance: { width: 104 },
  volume: { width: 176 },
  upgrade: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  upgradeText: { fontSize: 12, lineHeight: 15, fontWeight: '700' },

  footer: { alignItems: 'center', gap: 4, paddingTop: spacing.xs },
  footerMark: { width: 54, height: 15, opacity: 0.45 },
  version: { fontSize: 10.5, lineHeight: 14, letterSpacing: 0.6 },
});
