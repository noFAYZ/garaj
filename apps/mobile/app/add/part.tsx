import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import type { Vehicle } from '@vehicle-os/contracts';
import type { PartPosition } from '@vehicle-os/domain';
import { vehicleQuery } from '@vehicle-os/api-client/react';
import {
  PartForm,
  PartIcon,
  PositionPicker,
  positionLabel,
  useParts,
} from '@/components/parts-kit';
import { api } from '@/lib/api';
import { DialogScreen } from '@/lib/dialog-screen';
import { typeScale, useTheme } from '@/lib/theme';
import { Skeleton } from '@/lib/ui';
import { useLocalQuery } from '@/lib/local-query';

/**
 * A part or fluid recorded on its own, without an entry, as a dialog over the vehicle: its
 * position's drawing and name at the head, the vehicle under it, then the line's fields — the last
 * product there offered as "same as last time". With `partId`, the line is corrected instead.
 * Opened without a position, it first asks which.
 */
export default function AddPartScreen() {
  const params = useLocalSearchParams<{ vehicleId: string; position?: string; partId?: string }>();
  const vehicle = useLocalQuery(vehicleQuery(api, params.vehicleId));
  return vehicle.data ? (
    <AddPart vehicle={vehicle.data} start={params.position} partId={params.partId} />
  ) : (
    <DialogScreen title="Add a part or fluid">
      {vehicle.isError ? (
        <Quiet>{(vehicle.error as Error).message}</Quiet>
      ) : (
        <Skeleton width="100%" height={240} radius={20} />
      )}
    </DialogScreen>
  );
}

function AddPart({
  vehicle,
  start,
  partId,
}: {
  vehicle: Vehicle;
  start?: string;
  partId?: string;
}) {
  const router = useRouter();
  const { query, history, current, products, positions } = useParts(vehicle);
  const part = partId ? history.find((line) => line.id === partId) : undefined;
  const [picked, setPicked] = useState<PartPosition | null>((start as PartPosition) ?? null);
  const position = (part?.position as PartPosition | undefined) ?? picked;
  const label = position ? positionLabel(position) : null;

  return (
    <DialogScreen
      title={label ? (part ? `Edit ${label.toLowerCase()}` : label) : 'Add a part or fluid'}
      subtitle={<Quiet>{vehicle.displayName}</Quiet>}
      lead={position ? <PartIcon position={position} size={40} /> : undefined}
    >
      {partId && !part ? (
        query.isPending ? (
          <Skeleton width="100%" height={240} radius={20} />
        ) : (
          <Quiet>Not found. It may have been removed.</Quiet>
        )
      ) : position ? (
        <PartForm
          key={part?.id ?? position}
          vehicle={vehicle}
          position={position}
          part={part}
          last={part ? undefined : current.get(position)}
          products={products}
          onDone={() => router.back()}
        />
      ) : (
        <PositionPicker positions={positions} current={current} onPick={setPicked} />
      )}
    </DialogScreen>
  );
}

function Quiet({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text
      numberOfLines={2}
      style={[typeScale.caption, styles.quiet, { color: theme.mutedForeground }]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  quiet: { fontSize: 13, lineHeight: 17, fontWeight: '500' },
});
