import type { PluginFontSizes, PluginTheme } from "@getpaseo/plugin";

const PASEO_FONT_SIZES: PluginFontSizes = {
  sm: 12,
  base: 14,
  lg: 16,
  xl: 18,
  "2xl": 20,
  "3xl": 22,
  "4xl": 26,
  content: 15,
  code: 12,
};

/** Paseo's text sizes, as the user scaled them in Settings → Appearance. */
export function fontSizes(theme: PluginTheme): PluginFontSizes {
  return theme.fontSize ?? PASEO_FONT_SIZES;
}

export const textLineHeight = (size: number): number => Math.round(size * 1.4);

export function textSize(theme: PluginTheme, size: keyof PluginFontSizes): { fontSize: number; lineHeight: number } {
  const fontSize = fontSizes(theme)[size];
  return { fontSize, lineHeight: textLineHeight(fontSize) };
}

export const codeLineHeight = (size: number): number => Math.round(size * 1.5);
