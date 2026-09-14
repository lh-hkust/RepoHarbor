import { createTheme, alpha } from '@mui/material/styles';

declare module '@mui/material/styles' {
  interface Palette {
    custom: {
      surface2: string;
      surface3: string;
      textTertiary: string;
      borderSubtle: string;
      borderStrong: string;
      successSubtle: string;
      dangerSubtle: string;
      warningSubtle: string;
    };
  }
  interface PaletteOptions {
    custom: {
      surface2: string;
      surface3: string;
      textTertiary: string;
      borderSubtle: string;
      borderStrong: string;
      successSubtle: string;
      dangerSubtle: string;
      warningSubtle: string;
    };
  }
  interface TypographyVariants {
    fontMono: string;
  }
  interface TypographyVariantsOptions {
    fontMono: string;
  }
}

const fontSizeMap = {
  small: 14,
  base: 16,
  large: 18,
} as const;

export type ColorMode = 'light' | 'dark';
export type FontSize = 'small' | 'base' | 'large';

export function createAppTheme(colorMode: ColorMode, fontSize: FontSize) {
  return createTheme({
    palette: {
      mode: colorMode,
      primary: { main: '#1976d2' },
      secondary: { main: '#dc004e' },
      ...(colorMode === 'light'
        ? {
            background: { default: '#f5f5f5', paper: '#ffffff' },
            text: { primary: 'rgba(0, 0, 0, 0.87)', secondary: 'rgba(0, 0, 0, 0.6)' },
          }
        : {
            background: { default: '#1a1a1a', paper: '#242424' },
            text: { primary: 'rgba(255, 255, 255, 0.87)', secondary: 'rgba(255, 255, 255, 0.6)' },
          }),
      custom: {
        surface2: colorMode === 'light' ? '#f0f0f0' : '#2a2a2a',
        surface3: colorMode === 'light' ? '#e0e0e0' : '#333333',
        textTertiary: colorMode === 'light' ? 'rgba(0, 0, 0, 0.38)' : 'rgba(255, 255, 255, 0.38)',
        borderSubtle: colorMode === 'light' ? 'rgba(0, 0, 0, 0.08)' : 'rgba(255, 255, 255, 0.08)',
        borderStrong: colorMode === 'light' ? 'rgba(0, 0, 0, 0.2)' : 'rgba(255, 255, 255, 0.2)',
        successSubtle: alpha(colorMode === 'light' ? '#2e7d32' : '#66bb6a', 0.12),
        dangerSubtle: alpha(colorMode === 'light' ? '#c62828' : '#ef5350', 0.12),
        warningSubtle: alpha(colorMode === 'light' ? '#ed6c02' : '#ff9800', 0.12),
      },
    },
    spacing: 4,
    shape: { borderRadius: 6 },
    typography: {
      fontSize: fontSizeMap[fontSize],
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
      fontMono: '"Cascadia Code", "Fira Code", "JetBrains Mono", Consolas, monospace',
    },
    components: {
      MuiButton: { defaultProps: { disableElevation: true } },
      MuiDialog: { defaultProps: { maxWidth: 'sm', fullWidth: true } },
      MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    },
  });
}
