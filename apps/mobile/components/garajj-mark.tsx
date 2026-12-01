import { Image, View } from 'react-native';
import streaks from '@/assets/launch/streaks.png';
import tyre from '@/assets/launch/tyre.png';
import tyreDark from '@/assets/launch/tyre-dark.png';
import { useTheme } from '@/lib/theme';

/** Where the mark sits on the launch layers' 1024 canvas: the tyre's left to the streaks' tips. */
const MARK = { x: 220, y: 350, width: 585, height: 330 };

/**
 * Garajj's mark — the tyre and its red streaks — at any width, cut from the launch screen's own
 * layers (transparent, the tyre in the scheme's ink), so it stands on any surface in either scheme.
 */
export function GarajjMark({ width }: { width: number }) {
  const theme = useTheme();
  const scale = width / MARK.width;
  const layer = {
    position: 'absolute',
    left: -MARK.x * scale,
    top: -MARK.y * scale,
    width: 1024 * scale,
    height: 1024 * scale,
  } as const;
  return (
    <View
      style={{ width, height: MARK.height * scale, overflow: 'hidden' }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Image source={theme.dark ? tyreDark : tyre} style={layer} />
      <Image source={streaks} style={layer} />
    </View>
  );
}
