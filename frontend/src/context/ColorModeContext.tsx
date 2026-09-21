import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { ColorMode, FontSize } from '../theme/index';
import { api } from '../api';
import { logger } from '../utils/logger';

interface CustomColors {
  primary: string;
  secondary: string;
  background: string;
}

interface ColorModeContextValue {
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  toggleColorMode: () => void;
  customColors: CustomColors | null;
  setCustomColors: (colors: CustomColors) => void;
  clearCustomColors: () => void;
}

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

function normalizeFontSize(value: string | undefined | null): FontSize {
  if (value === 'small' || value === 'base' || value === 'large') return value;
  if (value === 'medium') return 'base';
  return 'base';
}

function isLightColor(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5;
}

function applyCustomThemeColors(colors: CustomColors) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--custom-primary', colors.primary);
  root.style.setProperty('--custom-secondary', colors.secondary);
  root.style.setProperty('--custom-background', colors.background);

  let styleEl = document.getElementById('custom-theme-override');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'custom-theme-override';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    .MuiButton-containedPrimary { background-color: ${colors.primary} !important; }
    .MuiButton-outlinedPrimary { border-color: ${colors.primary} !important; color: ${colors.primary} !important; }
    .MuiButton-textPrimary { color: ${colors.primary} !important; }
    .MuiChip-colorPrimary { background-color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked { color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked .MuiSwitch-thumb { background-color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked + .MuiSwitch-track { background-color: ${colors.primary} !important; }
    .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline { border-color: ${colors.primary} !important; box-shadow: 0 0 0 3px ${colors.primary}22 !important; }
    .MuiLinearProgress-barColorPrimary { background-color: ${colors.primary} !important; }
    .MuiTabs-indicator { background-color: ${colors.primary} !important; }
    .MuiListItemButton-root.Mui-selected { color: ${colors.primary} !important; }
    .MuiListItemButton-root.Mui-selected .MuiListItemIcon-root { color: ${colors.primary} !important; }
    body { background-color: ${colors.background} !important; }
  `;
}

function removeCustomThemeColors() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.removeProperty('--custom-primary');
  root.style.removeProperty('--custom-secondary');
  root.style.removeProperty('--custom-background');
  const styleEl = document.getElementById('custom-theme-override');
  if (styleEl) {
    styleEl.textContent = '';
  }
}

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [colorMode, setColorModeState] = useState<ColorMode>(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  });
  const [fontSize, setFontSizeState] = useState<FontSize>('base');
  const [customColors, setCustomColorsState] = useState<CustomColors | null>(null);

  useEffect(() => {
    api.getSettings().then((s) => {
      if (s.theme === 'light' || s.theme === 'dark') {
        setColorModeState(s.theme);
        removeCustomThemeColors();
        setCustomColorsState(null);
      } else if (s.theme === 'custom') {
        const colors: CustomColors = {
          primary: s.custom_primary_color || '#1976d2',
          secondary: s.custom_secondary_color || '#dc004e',
          background: s.custom_background_color || '#ffffff',
        };
        setCustomColorsState(colors);
        setColorModeState(isLightColor(colors.background) ? 'light' : 'dark');
        applyCustomThemeColors(colors);
      }
      setFontSizeState(normalizeFontSize(s.font_size));
    }).catch((e) => { logger.warn('color mode: settings load failed:', e); });
  }, []);

  const setColorMode = useCallback((mode: ColorMode) => {
    setColorModeState(mode);
  }, []);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
    api.updateSettings({ font_size: size }).catch((e: unknown) => logger.warn('color mode: font size update failed:', e));
  }, []);

  const setCustomColors = useCallback((colors: CustomColors) => {
    setCustomColorsState(colors);
    applyCustomThemeColors(colors);
    setColorModeState(isLightColor(colors.background) ? 'light' : 'dark');
  }, []);

  const clearCustomColors = useCallback(() => {
    setCustomColorsState(null);
    removeCustomThemeColors();
  }, []);

  const toggleColorMode = useCallback(() => {
    setColorModeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      api.updateSettings({ theme: next }).catch((e: unknown) => logger.warn('color mode: theme update failed:', e));
      removeCustomThemeColors();
      setCustomColorsState(null);
      return next;
    });
  }, []);

  return (
    <ColorModeContext.Provider value={{ colorMode, setColorMode, fontSize, setFontSize, toggleColorMode, customColors, setCustomColors, clearCustomColors }}>
      {children}
    </ColorModeContext.Provider>
  );
}

export function useColorMode(): ColorModeContextValue {
  const ctx = useContext(ColorModeContext);
  if (!ctx) throw new Error('useColorMode must be used within ColorModeProvider');
  return ctx;
}
