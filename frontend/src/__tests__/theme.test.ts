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

  it('should set fontSize based on the fontSize parameter', () => {
    expect(createAppTheme('light', 'small').typography.fontSize).toBe(14);
    expect(createAppTheme('light', 'base').typography.fontSize).toBe(16);
    expect(createAppTheme('light', 'large').typography.fontSize).toBe(18);
  });

  it('should have custom palette with surface2', () => {
    const lightTheme = createAppTheme('light', 'base');
    const darkTheme = createAppTheme('dark', 'base');
    expect((lightTheme.palette as any).custom.surface2).toBe('#f0f0f0');
    expect((darkTheme.palette as any).custom.surface2).toBe('#2a2a2a');
  });
});
