import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { pumpCountriesQuery, pumpPricesQuery } from '@vehicle-os/api-client/react';
import { Flag, groupSurface } from '@/components/settings-kit';
import { api } from '@/lib/api';
import { DATE_LOCALE } from '@/lib/format';
import {
  gradeName,
  pumpFigure,
  setFuelChoice,
  shownGrades,
  unitName,
  useFuelChoice,
} from '@/lib/fuel-prices';
import { Chip } from '@/lib/instrument';
import { flagUrl } from '@/lib/locale-options';
import { PressableScale } from '@/lib/motion';
import { ListPicker } from '@/lib/pickers';
import { figure, leaf, spacing, typeScale, useTheme } from '@/lib/theme';
import { Button, Skeleton } from '@/lib/ui';

const DAY = new Intl.DateTimeFormat(DATE_LOCALE, { day: 'numeric', month: 'short' });
/** Home's strip has room for three figures side by side. */
const MOST = 3;

/**
 * Today's pump prices along the foot of Home's hero (user asked, 2026-11-29): the grades picked,
 * each its name over its figure and unit; under them the country, the day the figures are from,
 * and the source's credit — a licence term (CC BY 4.0), and a link. The strip opens the picker.
 *
 * Quiet when the feed is down: the hero is about the garage, and a missing aside is no error.
 */
export function PumpStrip() {
  const theme = useTheme();
  const router = useRouter();
  const { country, grades } = useFuelChoice();
  const prices = useQuery({ ...pumpPricesQuery(api, country ?? ''), enabled: Boolean(country) });

  if (!country) {
    return (
      <PressableScale
        onPress={() => router.push('/settings/fuel')}
        accessibilityRole="button"
        scaleTo={0.98}
        style={[styles.strip, styles.empty, { borderTopColor: theme.border }]}
      >
        <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>
          Show today's fuel prices
        </Text>
        <Text style={[typeScale.caption, styles.pick, { color: theme.primary }]}>Pick country</Text>
      </PressableScale>
    );
  }
  if (prices.isPending) {
    return (
      <View style={[styles.strip, { borderTopColor: theme.border }]}>
        <View style={styles.cells}>
          {[0, 1].map((key) => (
            <View key={key} style={styles.cell}>
              <Skeleton width={44} height={9} />
              <Skeleton width={72} height={15} />
            </View>
          ))}
        </View>
      </View>
    );
  }
  if (!prices.data) return null;

  const data = prices.data;
  const shown = shownGrades(
    data.prices.map((price) => price.grade),
    grades,
  ).flatMap((grade) => data.prices.filter((price) => price.grade === grade));
  const said = shown
    .map(
      (price) =>
        `${gradeName(price.grade, data.country)} ${pumpFigure(price.price, price.currency)} a ${unitName(price.unit)}`,
    )
    .join(', ');

  return (
    <View style={[styles.strip, { borderTopColor: theme.border }]}>
      <PressableScale
        onPress={() => router.push('/settings/fuel')}
        accessibilityRole="button"
        accessibilityLabel={`Fuel prices in ${data.countryName}: ${said}`}
        accessibilityHint="Change the country or fuels"
        scaleTo={0.98}
        style={styles.cells}
      >
        {shown.map((price) => (
          <View key={price.grade} style={styles.cell}>
            <Text numberOfLines={1} style={[styles.grade, { color: theme.mutedForeground }]}>
              {gradeName(price.grade, data.country).toUpperCase()}
            </Text>
            <View style={styles.figureLine}>
              <Text numberOfLines={1} style={[figure, styles.price, { color: theme.foreground }]}>
                {pumpFigure(price.price, price.currency)}
              </Text>
              <Text style={[styles.unit, { color: theme.mutedForeground }]}>
                /{unitName(price.unit)}
              </Text>
            </View>
          </View>
        ))}
      </PressableScale>
      <View style={styles.foot}>
        <Flag currency={data.country} />
        <Text
          numberOfLines={1}
          style={[styles.footText, styles.where, { color: theme.mutedForeground }]}
        >
          {data.countryName} · {DAY.format(new Date(data.fetchedAt))}
        </Text>
        <Pressable
          onPress={() => void Linking.openURL(data.attribution.url).catch(() => undefined)}
          accessibilityRole="link"
          hitSlop={8}
          style={styles.credit}
        >
          <Text numberOfLines={1} style={[styles.footText, { color: theme.mutedForeground }]}>
            {data.attribution.label}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Whose prices and which fuels, for Settings and onboarding: the country (the phone's, until
 * changed) and its grades as chips, each with today's price, up to three of them on.
 */
export function PumpPicker() {
  const theme = useTheme();
  const { country, grades } = useFuelChoice();
  const countries = useQuery(pumpCountriesQuery(api));
  const prices = useQuery({ ...pumpPricesQuery(api, country ?? ''), enabled: Boolean(country) });
  const [picking, setPicking] = useState(false);

  const current = countries.data?.find((option) => option.code === country);
  const available = current?.grades ?? prices.data?.prices.map((price) => price.grade) ?? [];
  const shown = shownGrades(available, grades);
  const toggle = (grade: string) => {
    const next = shown.includes(grade)
      ? shown.filter((on) => on !== grade)
      : [...shown, grade].slice(-MOST);
    // One at least: a strip with nothing on it is the empty state, reached by no country.
    if (next.length > 0) setFuelChoice({ grades: next });
  };

  return (
    <View style={[styles.picker, groupSurface(theme)]}>
      <View style={styles.pickerRow}>
        {country ? <Flag currency={country} /> : null}
        <Text numberOfLines={1} style={[styles.pickerName, { color: theme.foreground }]}>
          {current?.name ?? prices.data?.countryName ?? (country ? country : 'No country yet')}
        </Text>
        <Button
          label={country ? 'Change' : 'Pick'}
          size="sm"
          icon="chevron-down"
          onPress={() => setPicking(true)}
          a11yLabel={`Country for fuel prices${current ? `, ${current.name}` : ''}. Change`}
        />
      </View>
      {country ? (
        <>
          <View style={[styles.rule, { backgroundColor: theme.border }]} />
          <Text style={[typeScale.overline, { color: theme.mutedForeground }]}>
            On Home · up to {MOST}
          </Text>
          {prices.isPending && countries.isPending ? (
            <Skeleton width="70%" height={32} radius={999} />
          ) : available.length > 0 ? (
            <View style={styles.chips}>
              {available.map((grade) => {
                const price = prices.data?.prices.find((one) => one.grade === grade);
                return (
                  <Chip
                    key={grade}
                    label={`${gradeName(grade, country)}${price ? ` · ${pumpFigure(price.price, price.currency)}` : ''}`}
                    selected={shown.includes(grade)}
                    onPress={() => toggle(grade)}
                  />
                );
              })}
            </View>
          ) : (
            <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>
              {countries.isError || prices.isError
                ? 'Prices could not be loaded. Try again later.'
                : 'No published prices for this country yet.'}
            </Text>
          )}
        </>
      ) : null}

      {picking ? (
        <ListPicker
          title="Fuel prices for"
          value={country ?? undefined}
          options={(countries.data ?? []).map((option) => ({
            value: option.code,
            label: option.name,
            hint: option.code,
            image: flagUrl(option.code),
          }))}
          placeholder="Search countries"
          onChange={(code) => {
            if (code !== country) setFuelChoice({ country: code, grades: null });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 8,
  },
  empty: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pick: { fontWeight: '600' },
  cells: { flexDirection: 'row', gap: spacing.md },
  cell: { flex: 1, minWidth: 0, gap: 3 },
  grade: { fontSize: 10, lineHeight: 13, fontWeight: '600', letterSpacing: 1 },
  figureLine: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  price: { flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  unit: { fontSize: 11, lineHeight: 20, fontWeight: '500' },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  footText: { fontSize: 11, lineHeight: 14, fontWeight: '500' },
  // The credit is a licence term: the country gives way before it does.
  where: { flexShrink: 1 },
  credit: { marginLeft: 'auto', flexShrink: 0 },
  picker: { ...leaf('md'), padding: spacing.md, gap: spacing.md },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pickerName: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  rule: { height: StyleSheet.hairlineWidth },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
