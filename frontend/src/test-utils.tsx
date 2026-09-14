import { render, type RenderOptions } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from './theme/index';
import { ColorModeProvider } from './context/ColorModeContext';
import type { ReactElement } from 'react';

const theme = createAppTheme('dark', 'base');

export function renderWithTheme(
  ui: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'>
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={theme}>
        <ColorModeProvider>{children}</ColorModeProvider>
      </ThemeProvider>
    ),
    ...options,
  });
}
