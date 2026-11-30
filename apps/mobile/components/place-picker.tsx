import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { PressableScale } from '@/lib/motion';
import { MenuSheet } from '@/lib/pickers';
import { herePlace, nearby, searchPlaces, type Place } from '@/lib/places';
import { radius, spacing, typeScale, useTheme } from '@/lib/theme';

/** What a pick is: a place on the map, or a name typed and kept as words. */
export interface PickedPlace {
  readonly name: string;
  readonly latitude?: number;
  readonly longitude?: number;
}

/**
 * Choosing a place (user, 2026-12-01: "better locations"): a search box over the places around
 * the phone, "Use my location" first, and what was typed kept as plain words when nothing on the
 * map is it. Results are OpenStreetMap's (lib/places), the nearest first.
 */
export function PlacePicker({
  title,
  value,
  onPick,
  onClear,
  onClose,
}: {
  title: string;
  value: string;
  onPick: (place: PickedPlace) => void;
  onClear?: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<Place[]>([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const near = useRef<{ latitude: number; longitude: number } | null>(null);

  useEffect(() => {
    void nearby().then((point) => {
      near.current = point;
    });
  }, []);

  // Searched a moment after the typing stops; a newer search cancels the one before it.
  useEffect(() => {
    const words = query.trim();
    if (words.length < 3) {
      setResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      searchPlaces(words, near.current, controller.signal)
        .then((found) => {
          setResults(found);
          setProblem(null);
        })
        .catch((error: Error) => {
          if (error.name !== 'AbortError') setProblem(error.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const pick = (place: PickedPlace) => {
    onPick(place);
    onClose();
  };
  const locate = async () => {
    setLocating(true);
    setProblem(null);
    try {
      pick(await herePlace());
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setLocating(false);
    }
  };
  const typed = query.trim();

  return (
    <MenuSheet title={title} onClose={onClose}>
      <View style={[styles.search, { backgroundColor: theme.muted }]}>
        <Ionicons name="search" size={17} color={theme.mutedForeground} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search a place or address"
          placeholderTextColor={theme.placeholder}
          autoFocus
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => (typed ? pick({ name: typed }) : undefined)}
          accessibilityLabel="Search a place"
          style={[typeScale.body, styles.input, { color: theme.foreground }]}
        />
        {searching ? <ActivityIndicator size="small" color={theme.mutedForeground} /> : null}
      </View>

      <ScrollView
        style={{ maxHeight: Math.round(height * 0.45) }}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
      >
        <Row
          icon="navigate"
          tone="primary"
          title="Use my location"
          busy={locating}
          onPress={() => void locate()}
        />
        {results.map((place) => (
          <Row
            key={`${place.latitude},${place.longitude},${place.name}`}
            icon="location-outline"
            title={place.name}
            detail={place.detail}
            onPress={() => pick(place)}
          />
        ))}
        {typed && !results.some((place) => place.name === typed) ? (
          <Row
            icon="text-outline"
            title={`Use “${typed}”`}
            detail="As written, not on the map"
            onPress={() => pick({ name: typed })}
          />
        ) : null}
        {value && onClear ? (
          <Row
            icon="close-circle-outline"
            title="No place"
            onPress={() => {
              onClear();
              onClose();
            }}
          />
        ) : null}
      </ScrollView>
      {problem ? (
        <Text accessibilityRole="alert" style={[typeScale.caption, { color: theme.destructive }]}>
          {problem}
        </Text>
      ) : null}
    </MenuSheet>
  );
}

function Row({
  icon,
  title,
  detail,
  tone,
  busy = false,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail?: string;
  tone?: 'primary';
  busy?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const ink = tone === 'primary' ? theme.primary : theme.foreground;
  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      accessibilityState={{ busy }}
      scaleTo={0.98}
      style={styles.row}
    >
      <View style={[styles.rowIcon, { backgroundColor: theme.muted }]}>
        {busy ? (
          <ActivityIndicator size="small" color={ink} />
        ) : (
          <Ionicons name={icon} size={17} color={ink} />
        )}
      </View>
      <View style={styles.rowWords}>
        <Text numberOfLines={1} style={[styles.rowTitle, { color: ink }]}>
          {title}
        </Text>
        {detail ? (
          <Text numberOfLines={1} style={[typeScale.caption, { color: theme.mutedForeground }]}>
            {detail}
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 48,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
  },
  input: { flex: 1, minWidth: 0, paddingVertical: 0 },
  list: { gap: 2, paddingTop: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingVertical: 6,
    borderRadius: radius.md,
  },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowWords: { flex: 1, minWidth: 0, gap: 1 },
  rowTitle: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
});
