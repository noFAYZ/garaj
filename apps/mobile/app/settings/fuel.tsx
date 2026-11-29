import { Ionicons } from '@expo/vector-icons';
import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { PumpPicker, PumpPreview } from '@/components/pump-prices';
import { SettingsPage } from '@/components/settings-kit';
import { Rise } from '@/lib/motion';
import { typeScale, useTheme } from '@/lib/theme';

const SOURCE = 'https://openvan.camp/';

/**
 * Whose pump prices Home's hero shows, and which fuels — the twin of onboarding's step. On top,
 * Home's foot as it will read, live as the picks change; then the picks; then the source's credit
 * (CC BY 4.0), a link — kept here rather than on Home (user asked). Few words (user asked).
 */
export default function FuelPricesScreen() {
  const theme = useTheme();
  return (
    <SettingsPage title="Fuel prices">
      <Rise index={1}>
        <PumpPreview />
      </Rise>
      <Rise index={2}>
        <PumpPicker />
      </Rise>
      <Rise index={3}>
        <Pressable
          onPress={() => void Linking.openURL(SOURCE).catch(() => undefined)}
          accessibilityRole="link"
          accessibilityLabel="Data: OpenVan.camp, licensed CC BY 4.0"
          hitSlop={8}
          style={styles.credit}
        >
          <Text style={[typeScale.caption, { color: theme.mutedForeground }]}>
            Weekly · Data: OpenVan.camp (CC BY 4.0)
          </Text>
          <Ionicons name="open-outline" size={12} color={theme.mutedForeground} />
        </Pressable>
      </Rise>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  credit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'center',
    paddingTop: 4,
  },
});
