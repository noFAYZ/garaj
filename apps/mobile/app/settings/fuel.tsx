import { Text } from 'react-native';
import { PumpPicker } from '@/components/pump-prices';
import { SettingsPage } from '@/components/settings-kit';
import { Rise } from '@/lib/motion';
import { typeScale, useTheme } from '@/lib/theme';

/** Whose pump prices Home's hero shows, and which fuels — the twin of onboarding's step. */
export default function FuelPricesScreen() {
  const theme = useTheme();
  return (
    <SettingsPage title="Fuel prices">
      <Rise index={1}>
        <PumpPicker />
      </Rise>
      <Rise index={2}>
        <Text style={[typeScale.caption, { color: theme.mutedForeground, paddingHorizontal: 4 }]}>
          Weekly averages of official and retailer pump prices, in the country's own currency. Kept
          on this phone. Data: OpenVan.camp (CC BY 4.0).
        </Text>
      </Rise>
    </SettingsPage>
  );
}
