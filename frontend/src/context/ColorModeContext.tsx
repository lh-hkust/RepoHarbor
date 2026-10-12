import { createContext } from 'react';
import { useConfig } from './ConfigContext';
import type { ColorMode, FontSize } from '../theme/index';

export interface ColorModeState {
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
  toggleColorMode: () => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  customColors: { primary: string; secondary: string; background: string } | null;
  setCustomColors: (colors: { primary: string; secondary: string; background: string }) => void;
  clearCustomColors: () => void;
}

export const ColorModeContext = createContext<ColorModeState | null>(null);
ColorModeContext.displayName = 'ColorModeContext';

export function useColorMode(): ColorModeState {
  const ctx = useConfig();
  return {
    colorMode: ctx.colorMode,
    setColorMode: ctx.setColorMode,
    toggleColorMode: ctx.toggleColorMode,
    fontSize: ctx.fontSize,
    setFontSize: ctx.setFontSize,
    customColors: ctx.customColors,
    setCustomColors: ctx.setCustomColors,
    clearCustomColors: ctx.clearCustomColors,
  };
}
