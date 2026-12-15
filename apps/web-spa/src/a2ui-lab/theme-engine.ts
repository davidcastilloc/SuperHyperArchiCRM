import type { CSSProperties } from 'react';

export type ThemeDensity = 'touch' | 'compact' | 'airy';

export interface ThemeSpec {
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentFg: string;
  radius: string;
  density: ThemeDensity;
  fontDisplay: string;
  fontMono: string;
}

const DENSITY_METRICS: Record<ThemeDensity, { controlH: string; pad: string; gap: string }> = {
  touch: { controlH: '48px', pad: '16px', gap: '14px' },
  compact: { controlH: '34px', pad: '10px', gap: '8px' },
  airy: { controlH: '42px', pad: '18px', gap: '16px' },
};

/** Computes whether a hex background color is dark using WCAG relative luminance. */
export function isDarkColor(hex: string): boolean {
  const raw = hex.trim().replace(/^#/, '');
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum < 0.45;
}

/** Converts a ThemeSpec into instant inline CSS Custom Properties (--shac-a2ui-* + shadcn tokens). */
export function themeSpecToCssVars(theme: ThemeSpec): CSSProperties {
  const m = DENSITY_METRICS[theme.density] ?? DENSITY_METRICS.compact;
  const dark = isDarkColor(theme.bg);
  return {
    '--shac-a2ui-bg': theme.bg,
    '--shac-a2ui-surface': theme.surface,
    '--shac-a2ui-surface-elevated': theme.surfaceElevated,
    '--shac-a2ui-border': theme.border,
    '--shac-a2ui-text': theme.text,
    '--shac-a2ui-text-muted': theme.textMuted,
    '--shac-a2ui-accent': theme.accent,
    '--shac-a2ui-accent-fg': theme.accentFg,
    '--shac-a2ui-radius': theme.radius,
    '--shac-a2ui-font-display': theme.fontDisplay,
    '--shac-a2ui-font-mono': theme.fontMono,
    '--shac-a2ui-control-h': m.controlH,
    '--shac-a2ui-pad': m.pad,
    '--shac-a2ui-gap': m.gap,
    '--background': theme.bg,
    '--foreground': theme.text,
    '--card': theme.surface,
    '--card-foreground': theme.text,
    '--popover': theme.surfaceElevated,
    '--popover-foreground': theme.text,
    '--primary': theme.accent,
    '--primary-foreground': theme.accentFg,
    '--secondary': theme.surfaceElevated,
    '--secondary-foreground': theme.text,
    '--muted': theme.surfaceElevated,
    '--muted-foreground': theme.textMuted,
    '--accent': theme.surfaceElevated,
    '--accent-foreground': theme.text,
    '--border': theme.border,
    '--input': theme.border,
    '--ring': theme.accent,
    '--radius': theme.radius,
    '--font-sans': theme.fontDisplay,
    '--font-mono': theme.fontMono,
    colorScheme: dark ? 'dark' : 'light',
    backgroundColor: theme.bg,
    color: theme.text,
    fontFamily: theme.fontDisplay,
  } as CSSProperties;
}
