import { useMemo, type ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { ColorModeProvider, useColorMode } from '../context/ColorModeContext';
import { createAppTheme } from '../theme/index';

function ThemedApp({ children }: { children: ReactNode }) {
  const { colorMode, fontSize } = useColorMode();
  const theme = useMemo(
    () => createAppTheme(colorMode, fontSize),
    [colorMode, fontSize]
  );

  return (
    <ThemeProvider theme={theme}>
      {children}
    </ThemeProvider>
  );
}

export function AppThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ColorModeProvider>
      <ThemedApp>
        {children}
      </ThemedApp>
    </ColorModeProvider>
  );
}
