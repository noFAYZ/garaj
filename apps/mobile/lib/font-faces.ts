/**
 * Which font file a piece of text is set in: Albert Sans, the web's face, for words and figures
 * alike (user, 2026-12-01: no mono).
 *
 * Each weight is its own family on a phone. `fontWeight` does nothing to a custom family, so the
 * weight already on a style picks the file.
 * `lib/font-text.tsx` and `lib/font-text-input.tsx` dress every Text and TextInput with this.
 */

import { StyleSheet, type StyleProp, type TextStyle } from 'react-native';

const SANS: Record<string, string> = {
  '100': 'AlbertSans_400Regular',
  '200': 'AlbertSans_400Regular',
  '300': 'AlbertSans_400Regular',
  '400': 'AlbertSans_400Regular',
  normal: 'AlbertSans_400Regular',
  '500': 'AlbertSans_500Medium',
  '600': 'AlbertSans_600SemiBold',
  '700': 'AlbertSans_700Bold',
  '800': 'AlbertSans_800ExtraBold',
  '900': 'AlbertSans_800ExtraBold',
  bold: 'AlbertSans_700Bold',
};

/**
 * A text's style with its font file chosen. The font goes after the style's own, so a style that
 * names a real family (the icon font, a header's bold) keeps it; only no family is resolved here.
 */
export function dressed(style: StyleProp<TextStyle>): StyleProp<TextStyle> {
  const flat = StyleSheet.flatten(style);
  const family = flat?.fontFamily;
  if (family) return style;
  const fontFamily = SANS[String(flat?.fontWeight ?? '400')] ?? SANS['400'];
  /*
   * The weight is spent choosing the file, then reset. Android asked for bold inside a family that
   * registers no bold style falls back to Roboto.
   */
  return [style, { fontFamily, fontWeight: 'normal' }];
}
