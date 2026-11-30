import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { planWall } from '@vehicle-os/api-client';
import { queryKeys } from '@vehicle-os/api-client/react';
import { api } from '@/lib/api';
import { useDiscardGuard } from '@/lib/discard';
import { DialogScreen } from '@/lib/dialog-screen';
import { Chip, Eyebrow, formLabel, Headline, Icon } from '@/lib/instrument';
import { radius, spacing, typeScale, useTheme } from '@/lib/theme';
import { Button } from '@/lib/ui';
import { useProfile } from '@/lib/vehicle-units';

/** Names people actually give garages, so the common case is one tap rather than typing. */
const SUGGESTIONS = ['Home', 'Work', 'Weekend', 'Project cars', 'Family'] as const;
const BAYS = 4;

/**
 * A new garage (GAPS §10), as a dialog over the screen that asked (user, 2026-12-01): the garage
 * as it will look — its mark, the name filling in as it is typed, its empty bays — then the name,
 * a row of common ones, and Create. One field, because a garage is a name and nothing else is
 * needed to start one; its currency follows the account's, everything else is set from the garage.
 *
 * Online only, on purpose: a garage is where other people are invited and where vehicles are
 * placed, and one created offline would be a place nobody else can see until it syncs. The
 * refusal says so rather than queueing it.
 */
export default function NewGarageScreen() {
  const theme = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const profile = useProfile();
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const release = useDiscardGuard(trimmed !== '');
  const currency = profile.data?.defaultCurrency;

  const create = useMutation({
    mutationFn: () =>
      api.garages.create({ name: trimmed, ...(currency ? { defaultCurrency: currency } : {}) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.garages() });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.plan() });
      release();
      router.back();
    },
  });

  // A plan refusal opens the upgrade screen from the query client; anything else is said here.
  const failure =
    create.error && !planWall(create.error)
      ? create.error instanceof Error && /network|fetch/i.test(create.error.message)
        ? 'A garage needs a connection to create — others have to be able to see it.'
        : create.error instanceof Error
          ? create.error.message
          : 'That did not work. Try again.'
      : null;

  const submit = () => {
    if (!trimmed || create.isPending) return;
    create.mutate();
  };

  return (
    <DialogScreen title="New garage" subtitle={<Subtitle currency={currency} />}>
      <ScrollView
        style={styles.body}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* The garage as it will be on Home, filling in as it is named. */}
        <View style={[styles.preview, { backgroundColor: theme.muted }]}>
          <View style={[styles.mark, { backgroundColor: theme.cardRaised }]}>
            <Icon name="garage" size={20} color={theme.foreground} />
          </View>
          <View style={styles.previewWords}>
            <Text
              numberOfLines={1}
              style={[
                styles.previewName,
                { color: trimmed ? theme.foreground : theme.mutedForeground },
              ]}
            >
              {trimmed || 'Your garage'}
            </Text>
            <View
              style={styles.bays}
              accessible
              accessibilityRole="image"
              accessibilityLabel="Four empty bays"
            >
              {Array.from({ length: BAYS }, (_, index) => (
                <View key={index} style={[styles.bay, { borderColor: theme.borderStrong }]} />
              ))}
            </View>
          </View>
        </View>

        <Headline
          label="Name"
          value={name}
          onChangeText={setName}
          placeholder="Name it"
          autoFocus
          maxLength={120}
          returnKeyType="done"
          onSubmitEditing={submit}
          error={failure ?? undefined}
        />

        <View style={styles.pick}>
          <Eyebrow style={[formLabel, styles.pickLabel]}>Or pick one</Eyebrow>
          <View style={styles.chips}>
            {SUGGESTIONS.map((suggestion) => (
              <Chip
                key={suggestion}
                label={suggestion}
                selected={trimmed === suggestion}
                onPress={() => {
                  setName(suggestion);
                }}
              />
            ))}
          </View>
        </View>
      </ScrollView>

      <Button
        label="Create garage"
        icon="add"
        variant="primary"
        pill
        disabled={!trimmed}
        loading={create.isPending}
        onPress={submit}
      />
    </DialogScreen>
  );
}

/** Under the title: that it starts empty, in the account's currency. */
function Subtitle({ currency }: { currency: string | undefined }) {
  const theme = useTheme();
  return (
    <Text numberOfLines={1} style={[typeScale.caption, { color: theme.mutedForeground }]}>
      {currency ? `No vehicles yet · ${currency}` : 'No vehicles yet'}
    </Text>
  );
}

const styles = StyleSheet.create({
  body: { flexShrink: 1 },
  content: { gap: spacing.md },
  preview: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
  },
  mark: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewWords: { flex: 1, minWidth: 0, gap: 8 },
  previewName: { fontSize: 16, lineHeight: 21, fontWeight: '700', letterSpacing: -0.3 },
  bays: { flexDirection: 'row', gap: 6 },
  bay: { flex: 1, height: 18, borderRadius: 6, borderWidth: 1.5, borderStyle: 'dashed' },
  pick: { gap: 6 },
  pickLabel: { paddingHorizontal: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm - 2 },
});
