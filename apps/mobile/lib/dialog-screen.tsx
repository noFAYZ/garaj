import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PressableScale } from './motion';
import { lift, radius, rimmed, spacing, useTheme } from './theme';
import { Icon } from './instrument';

/**
 * A route drawn as the app's dialog card (user, 2026-12-01: Add vehicle and New garage "as
 * dialog/modal"): presented as a transparent modal (app/_layout), it dims the screen it came from
 * and stands in the middle as the Log dialog does — the title, a line under it, an action, and a
 * round × at the right. The scrim, the × and Back all go back, so the screen's discard guard still
 * asks first. The body (a scroll and a footer) is the screen's own; the card shrinks to the room.
 */
export function DialogScreen({
  title,
  subtitle,
  lead,
  action,
  children,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Ahead of the title: what the dialog is about, as a picture. */
  lead?: ReactNode;
  /** Beside the ×: a control that belongs to the whole dialog. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={[
        styles.frame,
        { paddingTop: insets.top + spacing.sm, paddingBottom: insets.bottom + spacing.sm },
      ]}
    >
      <Pressable
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]}
      />
      <View
        accessibilityViewIsModal
        style={[styles.card, { backgroundColor: theme.popover }, rimmed(theme), lift(theme)]}
      >
        <View style={styles.head}>
          {lead}
          <View style={styles.heading}>
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={[styles.title, { color: theme.foreground }]}
            >
              {title}
            </Text>
            {subtitle}
          </View>
          {action}
          <PressableScale
            onPress={close}
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={8}
            scaleTo={0.9}
            style={[styles.close, { backgroundColor: theme.muted }]}
          >
            <Icon name="close" size={18} color={theme.foreground} />
          </PressableScale>
        </View>
        {children}
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  frame: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
  },
  // The Log dialog's card (components/add-sheet): it shrinks to the room, and its body scrolls.
  card: {
    width: '100%',
    maxWidth: 460,
    flexShrink: 1,
    borderRadius: radius.xxxl + 4,
    padding: spacing.lg,
    gap: spacing.md,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 40 },
  heading: { flex: 1, minWidth: 0, gap: 1 },
  title: { fontSize: 18, lineHeight: 23, fontWeight: '700', letterSpacing: -0.45 },
  close: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
