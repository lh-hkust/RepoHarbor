import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import type { ColorMode, FontSize } from '../theme/index';
import { api } from '../api';

interface ColorModeContextValue {
  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  toggleColorMode: () => void;
}

const ColorModeContext = createContext<ColorModeContextValue | null>(null);

function normalizeFontSize(value: string | undefined | null): FontSize {
  if (value === 'small' || value === 'base' || value === 'large') return value;
  if (value === 'medium') return 'base';
  return 'base';
}

export function ColorModeProvider({ children }: { children: ReactNode }) {
  const [colorMode, setColorModeState] = useState<ColorMode>(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
    return 'dark';
  });
  const [fontSize, setFontSizeState] = useState<FontSize>('base');

  useEffect(() => {
    api.getSettings().then((s) => {
      if (s.theme === 'light' || s.theme === 'dark') {
        setColorModeState(s.theme);
      }
      setFontSizeState(normalizeFontSize(s.font_size));
    }).catch(() => {});
  }, []);

  const setColorMode = useCallback((mode: ColorMode) => {
    setColorModeState(mode);
  }, []);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
    api.updateSettings({ font_size: size }).catch(console.error);
  }, []);

  const toggleColorMode = useCallback(() => {
    setColorModeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      api.updateSettings({ theme: next }).catch(console.error);
      return next;
    });
  }, []);

  return (
    <ColorModeContext.Provider value={{ colorMode, setColorMode, fontSize, setFontSize, toggleColorMode }}>
      {children}
    </ColorModeContext.Provider>
  );
}

export function useColorMode(): ColorModeContextValue {
  const ctx = useContext(ColorModeContext);
  if (!ctx) throw new Error('useColorMode must be used within ColorModeProvider');
  return ctx;
}
