import { describe, it, expect } from 'vitest';
import { createAppTheme } from '../theme';

describe('createAppTheme', () => {
  it('should create a light theme with correct palette mode', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.palette.mode).toBe('light');
  });

  it('should create a dark theme with correct palette mode', () => {
    const theme = createAppTheme('dark', 'base');
    expect(theme.palette.mode).toBe('dark');
  });

  it('should have spacing of 4', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.spacing(1)).toBe('4px');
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

  it('should have custom palette with surface2', () => {
    const lightTheme = createAppTheme('light', 'base');
    const darkTheme = createAppTheme('dark', 'base');
    expect(lightTheme.palette.custom.surface2).toBe('#f4f4f5');
    expect(darkTheme.palette.custom.surface2).toBe('#161618');
  });
});
