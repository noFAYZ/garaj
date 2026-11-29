import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDockSpace } from '@/components/dock';
import type { VehicleStatus } from '@vehicle-os/domain';
import { garagesQuery, vehiclesQuery } from '@vehicle-os/api-client/react';
import { TICKET_DROP } from '@/components/bay-stage';
import { VehicleTicketCard, VehicleTicketSkeleton } from '@/components/showroom';
import { useSpent } from '@/components/vehicle-card';
import { api } from '@/lib/api';
import { humanise } from '@/lib/format';
import { Chip, ToneTile } from '@/lib/instrument';
import { PressableScale, Rise, useScrollY } from '@/lib/motion';
import { Dropdown, type Anchor } from '@/lib/pickers';
import { radius, rimmed, spacing, typeScale, useTheme, leaf } from '@/lib/theme';
import { Button, IconButton } from '@/lib/ui';

/** Past this many vehicles, finding one by name is quicker than scrolling for it. */
const SEARCH_FROM = 5;

/**
 * Every vehicle, as a two-up grid — "which one", where the Garage tab answers "what is
 * happening".
 *
 * Filters appear only when they are a choice: garages once there are two, statuses once the list
 * holds more than one, search once there are enough vehicles to lose one.
 */
export default function VehiclesScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dockSpace = useDockSpace();
  const card = useWindowDimensions().width - spacing.lg * 2;
  const { onScroll } = useScrollY();
  const vehicles = useQuery(vehiclesQuery(api));
  const garages = useQuery(garagesQuery(api));
  const [status, setStatus] = useState<VehicleStatus | null>(null);
  const [query, setQuery] = useState('');
  // A garage card on the Garage tab opens this tab scoped to that garage.
  const { garageId } = useLocalSearchParams<{ garageId?: string }>();
  const [garage, setGarage] = useState<string | null>(garageId ?? null);
  const [picking, setPicking] = useState<Anchor | null>(null);
  const selector = useRef<ViewInstance>(null);
  useEffect(() => {
    if (garageId) setGarage(garageId);
  }, [garageId]);

  const all = vehicles.data?.data ?? [];
  const spent = useSpent(all);
  const garageList = garages.data ?? [];
  const garageName = new Map(garageList.map((item) => [item.id, item.name]));
  const inGarage = all.filter((vehicle) => !garage || vehicle.garageId === garage);
  const statuses = [...new Set(inGarage.map((vehicle) => vehicle.status))];
  const needle = query.trim().toLowerCase();
  const list = inGarage
    .filter((vehicle) => !status || vehicle.status === status)
    .filter(
      (vehicle) =>
        !needle ||
        [vehicle.displayName, vehicle.make, vehicle.model, vehicle.registrationIdentifier]
          .filter(Boolean)
          .some((field) => field!.toLowerCase().includes(needle)),
    );
  const filtered = Boolean(garage || status || needle);
  const garageTitle = garage
    ? (garageName.get(garage) ?? 'Garage')
    : garageList.length === 1
      ? garageList[0]!.name
      : 'All garages';
  const countIn = (id: string) => all.filter((vehicle) => vehicle.garageId === id).length;
  // Where a vehicle lives only matters when the grid mixes garages.
  const showGarage = garageList.length > 1 && !garage;

  return (
    <View style={{ flex: 1, backgroundColor: 'transparent' }}>
      <Animated.FlatList
        data={list}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyExtractor={(vehicle) => vehicle.id}
        contentContainerStyle={[
          styles.page,
          { paddingTop: insets.top + spacing.sm, paddingBottom: dockSpace },
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={
          <RefreshControl
            refreshing={vehicles.isFetching && !vehicles.isPending}
            onRefresh={() => {
              void vehicles.refetch();
              void garages.refetch();
            }}
            tintColor={theme.mutedForeground}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.lg, marginBottom: spacing.xs }}>
            <Rise>
              {/*
               * The garage, chosen in a selector where the title stood (user asked, 2026-11-29): its
               * name and a chevron, the list dropping from it. With one garage it simply names it.
               */}
              <View style={styles.top}>
                <PressableScale
                  ref={selector}
                  onPress={() =>
                    selector.current?.measureInWindow((x, top, width, height) =>
                      setPicking({ x, y: top, width, height }),
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`Garage, ${garageTitle}`}
                  accessibilityHint="Choose a garage"
                  scaleTo={0.96}
                  style={[styles.selector, { backgroundColor: theme.muted }]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.selectorText, { color: theme.foreground }]}
                  >
                    {garageTitle}
                  </Text>
                  <Ionicons name="chevron-down" size={16} color={theme.mutedForeground} />
                </PressableScale>
                <IconButton
                  icon="add"
                  tone="primary"
                  label="Add a vehicle"
                  onPress={() => router.push('/add/vehicle')}
                />
              </View>
            </Rise>

            {all.length >= SEARCH_FROM ? (
              <View
                style={[
                  styles.search,
                  { backgroundColor: theme.input, borderColor: theme.borderStrong },
                ]}
              >
                <Ionicons name="search" size={17} color={theme.mutedForeground} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search name, make or plate"
                  placeholderTextColor={theme.placeholder}
                  accessibilityLabel="Search vehicles"
                  autoCorrect={false}
                  returnKeyType="search"
                  style={[typeScale.body, styles.searchInput, { color: theme.foreground }]}
                />
                {query ? (
                  <PressableScale
                    onPress={() => setQuery('')}
                    accessibilityRole="button"
                    accessibilityLabel="Clear search"
                    hitSlop={10}
                  >
                    <Ionicons name="close-circle" size={18} color={theme.mutedForeground} />
                  </PressableScale>
                ) : null}
              </View>
            ) : null}

            {/* The statuses, once there is more than one; the garage is the title's. */}
            {statuses.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginHorizontal: -spacing.lg }}
                contentContainerStyle={styles.filters}
              >
                {statuses.map((value) => (
                  <Chip
                    key={value}
                    label={humanise(value)}
                    count={inGarage.filter((vehicle) => vehicle.status === value).length}
                    selected={status === value}
                    onPress={() => setStatus(status === value ? null : value)}
                  />
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          vehicles.isPending ? (
            <View
              accessibilityRole="progressbar"
              accessibilityLabel="Loading vehicles"
              style={{ gap: spacing.md + TICKET_DROP }}
            >
              {[0, 1].map((row) => (
                <VehicleTicketSkeleton key={row} width={card} />
              ))}
            </View>
          ) : filtered ? (
            <View style={[styles.empty, { backgroundColor: theme.cardRaised }, rimmed(theme)]}>
              <Text style={[typeScale.title, { color: theme.foreground }]}>No matches</Text>
              <Text
                style={[typeScale.caption, { color: theme.mutedForeground, textAlign: 'center' }]}
              >
                Nothing here fits those filters.
              </Text>
              <Button
                label="Clear filters"
                icon="close"
                size="sm"
                onPress={() => {
                  setGarage(null);
                  setStatus(null);
                  setQuery('');
                }}
              />
            </View>
          ) : (
            <View style={[styles.empty, { backgroundColor: theme.cardRaised }, rimmed(theme)]}>
              <ToneTile tone="neutral" size={64}>
                <Ionicons name="car-sport" size={30} color={theme.foreground} />
              </ToneTile>
              <Text style={[typeScale.title, { color: theme.foreground }]}>No vehicles yet</Text>
              <Text
                style={[typeScale.caption, { color: theme.mutedForeground, textAlign: 'center' }]}
              >
                Add one to start its history.
              </Text>
              <Button
                label="Add a vehicle"
                icon="add"
                variant="primary"
                onPress={() => router.push('/add/vehicle')}
              />
            </View>
          )
        }
        // One ticket a row, as on Home; room under each for the key that hangs below it.
        renderItem={({ item, index }) => (
          <Rise index={index} style={{ paddingBottom: TICKET_DROP }}>
            <VehicleTicketCard
              vehicle={item}
              width={card}
              spent={spent.get(item.id)}
              note={showGarage ? garageName.get(item.garageId) : undefined}
            />
          </Rise>
        )}
      />

      {picking ? (
        <Dropdown
          anchor={picking}
          options={[
            ...(garageList.length > 1
              ? [
                  {
                    label: 'All garages',
                    hint: String(all.length),
                    selected: garage === null,
                    onPress: () => {
                      setGarage(null);
                      setPicking(null);
                    },
                  },
                ]
              : []),
            ...garageList.map((item) => ({
              label: item.name,
              hint: String(countIn(item.id)),
              selected: garage === item.id || (garage === null && garageList.length === 1),
              onPress: () => {
                setGarage(item.id);
                setPicking(null);
              },
            })),
            {
              label: 'New garage',
              icon: 'add' as const,
              onPress: () => {
                setPicking(null);
                router.push('/add/garage');
              },
            },
          ]}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: spacing.lg, gap: spacing.md },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  selector: {
    flexShrink: 1,
    minWidth: 0,
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 16,
    paddingRight: 12,
    borderRadius: 999,
  },
  selectorText: {
    flexShrink: 1,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 46,
    borderRadius: radius.xl,
    borderWidth: 1,
    paddingHorizontal: spacing.lg,
  },
  searchInput: { flex: 1, paddingVertical: 10 },
  filters: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingBottom: 4,
  },
  empty: {
    alignItems: 'center',
    gap: spacing.sm,
    ...leaf('md'),
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.xl,
    paddingVertical: spacing.xxl,
  },
});
