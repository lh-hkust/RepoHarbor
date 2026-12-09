import { describe, it, expect } from 'vitest';
import { createAppTheme, isValidColorValue } from '../theme';

describe('createAppTheme', () => {
  it('should create a light theme with correct palette mode', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.palette.mode).toBe('light');
  });

  it('should create a dark theme with correct palette mode', () => {
    const theme = createAppTheme('dark', 'base');
    expect(theme.palette.mode).toBe('dark');
  });

  it('should have spacing of 8', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.spacing(1)).toBe('8px');
  });

  it('should have borderRadius of 6', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.shape.borderRadius).toBe(6);
  });

  it('should set root font-size based on the fontSize parameter', () => {
    const smallTheme = createAppTheme('light', 'small');
    const baseTheme = createAppTheme('light', 'base');
    const largeTheme = createAppTheme('light', 'large');
    const smallHtml = (smallTheme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown> | undefined)?.html as { fontSize: string } | undefined;
    const baseHtml = (baseTheme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown> | undefined)?.html as { fontSize: string } | undefined;
    const largeHtml = (largeTheme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown> | undefined)?.html as { fontSize: string } | undefined;
    expect(smallHtml?.fontSize).toContain('clamp(12px');
    expect(baseHtml?.fontSize).toContain('clamp(15px');
    expect(largeHtml?.fontSize).toContain('clamp(18px');
  });
});

describe('Custom palette properties', () => {
  it('should have custom palette with surface2', () => {
    const lightTheme = createAppTheme('light', 'base');
    const darkTheme = createAppTheme('dark', 'base');
    expect(lightTheme.palette.custom.surface2).toBe('#f4f4f5');
    expect(darkTheme.palette.custom.surface2).toBe('#161618');
  });

  it('should have all 14 custom palette properties in light mode', () => {
    const theme = createAppTheme('light', 'base');
    const c = theme.palette.custom;
    expect(c.surface1).toBeTruthy();
    expect(c.surface2).toBeTruthy();
    expect(c.surface3).toBeTruthy();
    expect(c.textTertiary).toBeTruthy();
    expect(c.borderSubtle).toBeTruthy();
    expect(c.border).toBeTruthy();
    expect(c.borderStrong).toBeTruthy();
    expect(c.accentSubtle).toBeTruthy();
    expect(c.accentText).toBeTruthy();
    expect(c.successSubtle).toBeTruthy();
    expect(c.dangerSubtle).toBeTruthy();
    expect(c.warningSubtle).toBeTruthy();
    expect(c.infoSubtle).toBeTruthy();
  });

  it('should have all 14 custom palette properties in dark mode', () => {
    const theme = createAppTheme('dark', 'base');
    const c = theme.palette.custom;
    expect(c.surface1).toBeTruthy();
    expect(c.surface2).toBeTruthy();
    expect(c.surface3).toBeTruthy();
    expect(c.textTertiary).toBeTruthy();
    expect(c.borderSubtle).toBeTruthy();
    expect(c.border).toBeTruthy();
    expect(c.borderStrong).toBeTruthy();
    expect(c.accentSubtle).toBeTruthy();
    expect(c.accentText).toBeTruthy();
    expect(c.successSubtle).toBeTruthy();
    expect(c.dangerSubtle).toBeTruthy();
    expect(c.warningSubtle).toBeTruthy();
    expect(c.infoSubtle).toBeTruthy();
  });

  it('should have different surface values for light and dark', () => {
    const light = createAppTheme('light', 'base');
    const dark = createAppTheme('dark', 'base');
    expect(light.palette.custom.surface1).not.toBe(dark.palette.custom.surface1);
    expect(light.palette.custom.surface3).not.toBe(dark.palette.custom.surface3);
    expect(light.palette.custom.textTertiary).not.toBe(dark.palette.custom.textTertiary);
    expect(light.palette.custom.borderSubtle).not.toBe(dark.palette.custom.borderSubtle);
    expect(light.palette.custom.border).not.toBe(dark.palette.custom.border);
    expect(light.palette.custom.borderStrong).not.toBe(dark.palette.custom.borderStrong);
    expect(light.palette.custom.accentSubtle).not.toBe(dark.palette.custom.accentSubtle);
    expect(light.palette.custom.accentText).not.toBe(dark.palette.custom.accentText);
    expect(light.palette.custom.successSubtle).not.toBe(dark.palette.custom.successSubtle);
    expect(light.palette.custom.dangerSubtle).not.toBe(dark.palette.custom.dangerSubtle);
    expect(light.palette.custom.warningSubtle).not.toBe(dark.palette.custom.warningSubtle);
    expect(light.palette.custom.infoSubtle).not.toBe(dark.palette.custom.infoSubtle);
  });

  it('should have accentSubtle as rgba value', () => {
    const light = createAppTheme('light', 'base');
    const dark = createAppTheme('dark', 'base');
    expect(light.palette.custom.accentSubtle).toMatch(/^rgba\(/);
    expect(dark.palette.custom.accentSubtle).toMatch(/^rgba\(/);
    expect(light.palette.custom.successSubtle).toMatch(/^rgba\(/);
    expect(dark.palette.custom.successSubtle).toMatch(/^rgba\(/);
    expect(light.palette.custom.dangerSubtle).toMatch(/^rgba\(/);
    expect(dark.palette.custom.dangerSubtle).toMatch(/^rgba\(/);
    expect(light.palette.custom.warningSubtle).toMatch(/^rgba\(/);
    expect(dark.palette.custom.warningSubtle).toMatch(/^rgba\(/);
    expect(light.palette.custom.infoSubtle).toMatch(/^rgba\(/);
    expect(dark.palette.custom.infoSubtle).toMatch(/^rgba\(/);
  });

  it('should have border colors as hex values', () => {
    const light = createAppTheme('light', 'base');
    const dark = createAppTheme('dark', 'base');
    expect(light.palette.custom.border).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.border).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(light.palette.custom.borderStrong).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.borderStrong).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(light.palette.custom.borderSubtle).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.borderSubtle).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it('should have surface colors as hex values', () => {
    const light = createAppTheme('light', 'base');
    const dark = createAppTheme('dark', 'base');
    expect(light.palette.custom.surface1).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.surface1).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(light.palette.custom.surface2).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.surface2).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(light.palette.custom.surface3).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(dark.palette.custom.surface3).toMatch(/^#[0-9a-fA-F]{6}$/);
  });
});

describe('Custom color CSS variables in MUI components', () => {
  it('should use --custom-primary CSS variable in MuiButton containedPrimary', () => {
    const theme = createAppTheme('dark', 'base');
    const buttonOverrides = theme.components?.MuiButton?.styleOverrides as Record<string, unknown> | undefined;
    const containedPrimary = buttonOverrides?.containedPrimary as Record<string, unknown> | undefined;
    expect(containedPrimary?.backgroundColor).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiButton outlinedPrimary', () => {
    const theme = createAppTheme('light', 'base');
    const buttonOverrides = theme.components?.MuiButton?.styleOverrides as Record<string, unknown> | undefined;
    const outlinedPrimary = buttonOverrides?.outlinedPrimary as Record<string, unknown> | undefined;
    expect(outlinedPrimary?.borderColor).toContain('var(--custom-primary');
    expect(outlinedPrimary?.color).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiButton textPrimary', () => {
    const theme = createAppTheme('light', 'base');
    const buttonOverrides = theme.components?.MuiButton?.styleOverrides as Record<string, unknown> | undefined;
    const textPrimary = buttonOverrides?.textPrimary as Record<string, unknown> | undefined;
    expect(textPrimary?.color).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiOutlinedInput focus', () => {
    const theme = createAppTheme('dark', 'base');
    const inputOverrides = theme.components?.MuiOutlinedInput?.styleOverrides as Record<string, unknown> | undefined;
    const root = inputOverrides?.root as Record<string, unknown> | undefined;
    expect(JSON.stringify(root)).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiChip colorPrimary', () => {
    const theme = createAppTheme('light', 'base');
    const chipOverrides = theme.components?.MuiChip?.styleOverrides as Record<string, unknown> | undefined;
    const colorPrimary = chipOverrides?.colorPrimary as Record<string, unknown> | undefined;
    expect(colorPrimary?.backgroundColor).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiSwitch checked', () => {
    const theme = createAppTheme('dark', 'base');
    const switchOverrides = theme.components?.MuiSwitch?.styleOverrides as Record<string, unknown> | undefined;
    const colorPrimary = switchOverrides?.colorPrimary as Record<string, unknown> | undefined;
    expect(JSON.stringify(colorPrimary)).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiTabs indicator', () => {
    const theme = createAppTheme('light', 'base');
    const tabsOverrides = theme.components?.MuiTabs?.styleOverrides as Record<string, unknown> | undefined;
    const indicator = tabsOverrides?.indicator as Record<string, unknown> | undefined;
    expect(indicator?.backgroundColor).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiLinearProgress bar', () => {
    const theme = createAppTheme('dark', 'base');
    const progressOverrides = theme.components?.MuiLinearProgress?.styleOverrides as Record<string, unknown> | undefined;
    const barColorPrimary = progressOverrides?.barColorPrimary as Record<string, unknown> | undefined;
    expect(barColorPrimary?.backgroundColor).toContain('var(--custom-primary');
  });

  it('should use --custom-primary CSS variable in MuiListItemButton active state', () => {
    const theme = createAppTheme('light', 'base');
    const listItemOverrides = theme.components?.MuiListItemButton?.styleOverrides as Record<string, unknown> | undefined;
    expect(JSON.stringify(listItemOverrides)).toContain('var(--custom-primary');
  });

  it('should provide fallback value after var(--custom-primary)', () => {
    const theme = createAppTheme('dark', 'base');
    const buttonOverrides = theme.components?.MuiButton?.styleOverrides as Record<string, unknown> | undefined;
    const containedPrimary = buttonOverrides?.containedPrimary as Record<string, unknown> | undefined;
    const bgColor = containedPrimary?.backgroundColor as string;
    expect(bgColor).toMatch(/var\(--custom-primary,\s*#[0-9a-fA-F]{6}\)/);
  });
});

describe('Body background CSS variable fallback', () => {
  it('should use --custom-background CSS variable in body for dark mode', () => {
    const theme = createAppTheme('dark', 'base');
    const cssBaseline = theme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown> | undefined;
    const body = cssBaseline?.body as Record<string, unknown> | undefined;
    expect(body?.backgroundColor).toContain('var(--custom-background');
    expect(body?.backgroundColor).toContain('#08090a');
  });

  it('should use --custom-background CSS variable in body for light mode', () => {
    const theme = createAppTheme('light', 'base');
    const cssBaseline = theme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown> | undefined;
    const body = cssBaseline?.body as Record<string, unknown> | undefined;
    expect(body?.backgroundColor).toContain('var(--custom-background');
    expect(body?.backgroundColor).toContain('#ffffff');
  });

  it('should have different fallback colors for light and dark body background', () => {
    const lightTheme = createAppTheme('light', 'base');
    const darkTheme = createAppTheme('dark', 'base');
    const lightBody = (lightTheme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown>)?.body as Record<string, unknown>;
    const darkBody = (darkTheme.components?.MuiCssBaseline?.styleOverrides as Record<string, unknown>)?.body as Record<string, unknown>;
    expect(lightBody.backgroundColor).not.toBe(darkBody.backgroundColor);
  });
});

describe('isValidColorValue', () => {
  it('should accept 6-digit hex colors', () => {
    expect(isValidColorValue('#ff0000')).toBe(true);
    expect(isValidColorValue('#5e6ad2')).toBe(true);
  });

  it('should accept 3-digit hex colors', () => {
    expect(isValidColorValue('#fff')).toBe(true);
    expect(isValidColorValue('#000')).toBe(true);
  });

  it('should accept 8-digit hex colors (with alpha)', () => {
    expect(isValidColorValue('#ff0000ff')).toBe(true);
  });

  it('should accept rgba colors', () => {
    expect(isValidColorValue('rgba(255, 0, 0, 0.5)')).toBe(true);
    expect(isValidColorValue('rgb(255, 0, 0)')).toBe(true);
  });

  it('should reject invalid color values', () => {
    expect(isValidColorValue('red')).toBe(false);
    expect(isValidColorValue('xyz')).toBe(false);
    expect(isValidColorValue('#gggggg')).toBe(false);
    expect(isValidColorValue('')).toBe(false);
  });
});
describe('Table head contrast (VI-13)', () => {
  // WCAG 2.x relative luminance + contrast ratio
  function channelLuminance(value: number): number {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function relativeLuminance(hex: string): number {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
  }
  function contrastRatio(a: string, b: string): number {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    const [lighter, darker] = la >= lb ? [la, lb] : [lb, la];
    return (lighter + 0.05) / (darker + 0.05);
  }

  it('dark table head color meets WCAG AA (>= 4.5:1) on dark paper', () => {
    const theme = createAppTheme('dark', 'base');
    const head = (theme.components?.MuiTableCell?.styleOverrides as Record<string, Record<string, unknown>>)?.head;
    expect(head?.color).toBe('#9b9b9b');
    expect(contrastRatio(head?.color as string, '#0f0f10')).toBeGreaterThanOrEqual(4.5);
  });

  it('light table head color meets WCAG AA (>= 4.5:1) on light paper', () => {
    const theme = createAppTheme('light', 'base');
    const head = (theme.components?.MuiTableCell?.styleOverrides as Record<string, Record<string, unknown>>)?.head;
    expect(head?.color).toBe('#6b6b6b');
    expect(contrastRatio(head?.color as string, '#fafafa')).toBeGreaterThanOrEqual(4.5);
  });

  it('table head uses the caption scale with weight 500 (VI-13)', () => {
    const theme = createAppTheme('dark', 'base');
    const head = (theme.components?.MuiTableCell?.styleOverrides as Record<string, Record<string, unknown>>)?.head;
    expect(head?.fontSize).toBe('0.75rem');
    expect(head?.fontWeight).toBe(500);
  });
});

describe('Typography token convergence (VI-01/VI-02)', () => {
  it('h1 is the single page-title size (2rem, VI-02)', () => {
    const theme = createAppTheme('dark', 'base');
    expect(theme.typography.h1.fontSize).toBe('2rem');
  });

  it('fontMono carries a default fontSize so consumers need no override (VI-01)', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.typography.fontMono.fontFamily).toContain('Geist Mono');
    expect(theme.typography.fontMono.fontSize).toBe('0.8125rem');
  });
});
