import { createTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';

declare module '@mui/material/styles' {
  interface Palette {
    custom: {
      surface1: string;
      surface2: string;
      surface3: string;
      textTertiary: string;
      borderSubtle: string;
      border: string;
      borderStrong: string;
      accentSubtle: string;
      accentText: string;
      successSubtle: string;
      dangerSubtle: string;
      warningSubtle: string;
      infoSubtle: string;
    };
  }
  interface PaletteOptions {
    custom: {
      surface1: string;
      surface2: string;
      surface3: string;
      textTertiary: string;
      borderSubtle: string;
      border: string;
      borderStrong: string;
      accentSubtle: string;
      accentText: string;
      successSubtle: string;
      dangerSubtle: string;
      warningSubtle: string;
      infoSubtle: string;
    };
  }
  interface TypographyVariants {
    fontMono: { fontFamily: string; fontSize: string };
  }
  interface TypographyVariantsOptions {
    fontMono: { fontFamily: string; fontSize: string };
  }
}

declare module '@mui/material/Typography' {
  interface TypographyPropsVariantOverrides {
    fontMono: true;
  }
}

const ACCENT = '#5e6ad2';
const ACCENT_HOVER = '#6b78de';
const ACCENT_TEXT_DARK = '#a4adff';
const ACCENT_TEXT_LIGHT = '#4f5bc7';

const fontSizeClamp = {
  small: 'clamp(12px, 0.25vw + 9px, 14px)',
  base: 'clamp(15px, 0.35vw + 10.5px, 18px)',
  large: 'clamp(18px, 0.45vw + 12px, 22px)',
} as const;

export type ColorMode = 'light' | 'dark';
export type FontSize = 'small' | 'base' | 'large';

export function isValidColorValue(value: string): boolean {
  return /^#[0-9A-Fa-f]{3,8}$/.test(value) || /^rgba?\([^)]+\)$/.test(value);
}

export function createAppTheme(colorMode: ColorMode, fontSize: FontSize): Theme {
  const isDark = colorMode === 'dark';
  const rootFontSize = fontSizeClamp[fontSize];

  return createTheme({
    palette: {
      mode: colorMode,
      primary: {
        main: ACCENT,
        dark: isDark ? ACCENT_HOVER : '#4f5bc7',
        light: isDark ? ACCENT_TEXT_DARK : ACCENT_HOVER,
        contrastText: '#ffffff',
      },
      secondary: { main: '#dc004e' },
      success: { main: '#4cb782', contrastText: '#fff' },
      error: { main: '#e5484d', contrastText: '#fff' },
      warning: { main: '#f5a623' },
      info: { main: '#0288d1' },
      ...(isDark
        ? {
            background: { default: '#08090a', paper: '#0f0f10' },
            text: {
              primary: '#f7f7f7',
              secondary: '#9b9b9b',
              disabled: '#5e5e5e',
            },
            divider: '#232327',
          }
        : {
            background: { default: '#ffffff', paper: '#fafafa' },
            text: {
              primary: '#1a1a1a',
              secondary: '#6b6b6b',
              disabled: '#9b9b9b',
            },
            divider: '#e4e4e7',
          }),
      custom: {
        surface1: isDark ? '#0f0f10' : '#fafafa',
        surface2: isDark ? '#161618' : '#f4f4f5',
        surface3: isDark ? '#1c1c20' : '#e8e8ea',
        textTertiary: isDark ? '#5e5e5e' : '#9b9b9b',
        borderSubtle: isDark ? '#1a1a1d' : '#f0f0f1',
        border: isDark ? '#232327' : '#e4e4e7',
        borderStrong: isDark ? '#333338' : '#d4d4d8',
        accentSubtle: isDark
          ? 'rgba(94, 106, 210, 0.12)'
          : 'rgba(94, 106, 210, 0.08)',
        accentText: isDark ? ACCENT_TEXT_DARK : ACCENT_TEXT_LIGHT,
        successSubtle: isDark
          ? 'rgba(76, 183, 130, 0.12)'
          : 'rgba(76, 183, 130, 0.08)',
        dangerSubtle: isDark
          ? 'rgba(229, 72, 77, 0.12)'
          : 'rgba(229, 72, 77, 0.08)',
        warningSubtle: isDark
          ? 'rgba(245, 166, 35, 0.12)'
          : 'rgba(245, 166, 35, 0.08)',
        infoSubtle: isDark
          ? 'rgba(2, 136, 209, 0.12)'
          : 'rgba(2, 136, 209, 0.08)',
      },
    },
    spacing: 8,
    shape: { borderRadius: 6 },
    typography: {
      fontFamily:
        "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif",
      // VI-01: fontMono defaults to the body2 size so mono consumers do not
      // hand-write fontSize overrides; denser code text (checksums) may still
      // deviate explicitly.
      fontMono: {
        fontFamily: "'Geist Mono', 'JetBrains Mono', 'Fira Code', Consolas, monospace",
        fontSize: '0.8125rem',
      },
      fontWeightLight: 400,
      fontWeightRegular: 400,
      fontWeightMedium: 500,
      fontWeightBold: 700,
      // VI-02: h1 is the single page-title size (PageHeader renders it
      // directly, no per-page overrides).
      h1: { fontSize: '2rem', fontWeight: 700, letterSpacing: '-0.02em' },
      h2: { fontSize: '1.25rem', fontWeight: 600, letterSpacing: '-0.02em' },
      h3: { fontSize: '1.125rem', fontWeight: 600, letterSpacing: '-0.01em' },
      h4: { fontSize: '1rem', fontWeight: 600 },
      h5: { fontSize: '0.9375rem', fontWeight: 600 },
      h6: { fontSize: '0.9375rem', fontWeight: 700, letterSpacing: '-0.02em' },
      subtitle1: { fontSize: '0.9375rem', fontWeight: 600 },
      subtitle2: { fontSize: '0.8125rem', fontWeight: 600 },
      body1: { fontSize: '0.875rem', fontWeight: 500 },
      body2: { fontSize: '0.8125rem', fontWeight: 400 },
      caption: { fontSize: '0.75rem', fontWeight: 400 },
      overline: {
        fontSize: '0.6875rem',
        fontWeight: 500,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
      },
      button: { fontSize: '0.75rem', fontWeight: 500, textTransform: 'none' },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          html: { height: '100%', fontSize: rootFontSize },
          body: {
            height: '100%',
            backgroundColor: `var(--custom-background, ${isDark ? '#08090a' : '#ffffff'})`,
            WebkitFontSmoothing: 'antialiased',
            MozOsxFontSmoothing: 'grayscale',
          },
          '#root': { height: '100%' },
          '::-webkit-scrollbar': { width: '6px', height: '6px' },
          '::-webkit-scrollbar-track': { background: 'transparent' },
          '::-webkit-scrollbar-thumb': {
            background: isDark ? '#333338' : '#d4d4d8',
            borderRadius: '99px',
          },
          '::-webkit-scrollbar-thumb:hover': {
            background: isDark ? '#5e5e5e' : '#9b9b9b',
          },
          '@keyframes pulse': {
            '0%, 100%': { opacity: 1 },
            '50%': { opacity: 0.5 },
          },
        },
      },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: {
          root: {
            borderRadius: 6,
            textTransform: 'none',
            fontSize: '0.75rem',
            fontWeight: 500,
            padding: '4px 10px',
            minWidth: 'auto',
            border: '1px solid transparent',
          },
          outlined: {
            border: `1px solid ${isDark ? '#333338' : '#d4d4d8'}`,
          },
          containedPrimary: {
            backgroundColor: `var(--custom-primary, ${ACCENT})`,
            '&:hover': {
              backgroundColor: `var(--custom-primary, ${ACCENT})`,
              filter: 'brightness(1.1)',
            },
          },
          outlinedPrimary: {
            borderColor: `var(--custom-primary, ${ACCENT})`,
            color: `var(--custom-primary, ${ACCENT})`,
            '&:hover': {
              borderColor: `var(--custom-primary, ${ACCENT})`,
              backgroundColor: isDark ? 'rgba(94, 106, 210, 0.12)' : 'rgba(94, 106, 210, 0.08)',
            },
          },
          textPrimary: {
            color: `var(--custom-primary, ${ACCENT})`,
            '&:hover': {
              backgroundColor: isDark ? 'rgba(94, 106, 210, 0.12)' : 'rgba(94, 106, 210, 0.08)',
            },
          },
        },
      },
      MuiCard: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            border: `1px solid ${isDark ? '#232327' : '#e4e4e7'}`,
            transition: 'border-color 120ms ease, background-color 120ms ease, transform 120ms ease',
            '&:hover': {
              backgroundColor: isDark ? '#161618' : '#f4f4f5',
              borderColor: isDark ? '#333338' : '#d4d4d8',
              transform: 'translateY(-1px)',
            },
          },
        },
      },
      MuiCardContent: {
        styleOverrides: {
          root: { padding: 16, '&:last-child': { paddingBottom: 16 } },
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            backgroundColor: isDark ? '#0f0f10' : '#fafafa',
            fontSize: '0.8125rem',
            '& .MuiOutlinedInput-notchedOutline': {
              borderColor: isDark ? '#232327' : '#e4e4e7',
            },
            '&:hover .MuiOutlinedInput-notchedOutline': {
              borderColor: isDark ? '#333338' : '#d4d4d8',
            },
            '&.Mui-focused .MuiOutlinedInput-notchedOutline': {
              borderColor: `var(--custom-primary, ${ACCENT})`,
              borderWidth: 1,
              boxShadow: `0 0 0 3px color-mix(in srgb, var(--custom-primary, ${ACCENT}) ${isDark ? 12 : 8}%, transparent)`,
            },
          },
        },
      },
      MuiChip: {
        styleOverrides: {
          root: {
            borderRadius: 99,
            fontSize: '0.6875rem',
            fontWeight: 500,
            height: 'auto',
            padding: '2px 8px',
          },
          colorPrimary: {
            backgroundColor: `var(--custom-primary, ${ACCENT})`,
          },
        },
      },
      MuiListItemButton: {
        styleOverrides: {
          root: {
            borderRadius: 6,
            fontSize: '0.8125rem',
            fontWeight: 500,
            color: isDark ? '#9b9b9b' : '#6b6b6b',
            '&:hover': {
              backgroundColor: isDark ? '#161618' : '#f4f4f5',
              color: isDark ? '#f7f7f7' : '#1a1a1a',
            },
            '&.active, &.Mui-selected': {
              backgroundColor: isDark
                ? 'rgba(94, 106, 210, 0.12)'
                : 'rgba(94, 106, 210, 0.08)',
              color: `var(--custom-primary, ${isDark ? ACCENT_TEXT_DARK : ACCENT_TEXT_LIGHT})`,
              '& .MuiListItemIcon-root': {
                color: `var(--custom-primary, ${isDark ? ACCENT_TEXT_DARK : ACCENT_TEXT_LIGHT})`,
              },
            },
          },
        },
      },
      MuiTableCell: {
        styleOverrides: {
          root: {
            fontSize: '0.875rem',
            fontWeight: 500,
            padding: 12,
            borderBottom: `1px solid ${isDark ? '#1a1a1d' : '#f0f0f1'}`,
          },
          // VI-13: header color tracks text.secondary (>= 4.5:1 on both
          // themes) and the size was bumped to the caption scale so column
          // names stay readable in dark mode.
          head: {
            fontSize: '0.75rem',
            fontWeight: 500,
            textTransform: 'uppercase',
            letterSpacing: '0.04em',
            color: isDark ? '#9b9b9b' : '#6b6b6b',
            borderBottom: `1px solid ${isDark ? '#232327' : '#e4e4e7'}`,
          },
        },
      },
      MuiDrawer: {
        styleOverrides: {
          paper: {
            backgroundColor: isDark ? '#0f0f10' : '#fafafa',
            borderRight: `1px solid ${isDark ? '#232327' : '#e4e4e7'}`,
          },
        },
      },
      MuiPaper: {
        styleOverrides: {
          root: { borderRadius: 6 },
        },
      },
      MuiDialog: {
        defaultProps: { maxWidth: 'sm', fullWidth: true },
        styleOverrides: {
          paper: {
            borderRadius: 6,
            border: `1px solid ${isDark ? '#232327' : '#e4e4e7'}`,
          },
        },
      },
      MuiTextField: {
        defaultProps: { size: 'small', fullWidth: true },
      },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            fontSize: '0.6875rem',
            borderRadius: 6,
          },
        },
      },
      MuiLinearProgress: {
        styleOverrides: {
          root: { borderRadius: 99, height: 3 },
          barColorPrimary: {
            backgroundColor: `var(--custom-primary, ${ACCENT})`,
          },
        },
      },
      MuiSwitch: {
        styleOverrides: {
          colorPrimary: {
            '&.Mui-checked': {
              color: `var(--custom-primary, ${ACCENT})`,
              '& + .MuiSwitch-track': {
                backgroundColor: `var(--custom-primary, ${ACCENT})`,
              },
              '& .MuiSwitch-thumb': {
                backgroundColor: `var(--custom-primary, ${ACCENT})`,
              },
            },
          },
        },
      },
      MuiTabs: {
        styleOverrides: {
          indicator: {
            backgroundColor: `var(--custom-primary, ${ACCENT})`,
          },
        },
      },
    },
  });
}
