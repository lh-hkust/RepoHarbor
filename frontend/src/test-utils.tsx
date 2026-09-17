import { render, type RenderOptions } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from './theme/index';
import { ColorModeProvider } from './context/ColorModeContext';
import { MockConfigProvider, type MockConfigData } from './__mocks__/config';
import type { MockApi } from './__mocks__/api';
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

export function renderWithProviders(
  ui: ReactElement,
  options?: { mocks?: Partial<MockApi>; config?: Partial<MockConfigData> } & Omit<RenderOptions, 'wrapper'>
) {
  const { mocks, config, ...renderOptions } = options ?? {};
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={theme}>
        <ColorModeProvider>
          <MockConfigProvider config={config}>
            {children}
          </MockConfigProvider>
        </ColorModeProvider>
      </ThemeProvider>
    ),
    ...renderOptions,
  });
}
