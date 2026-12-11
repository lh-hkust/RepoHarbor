import { render } from '@testing-library/react';
import type { RenderOptions } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from './theme/index';
import { MockConfigProvider } from './__mocks__/config';
import type { MockConfigData } from './__mocks__/config';
import type { MockApi } from './__mocks__/api';
import type { ReactElement } from 'react';

/** The theme every test render uses; exported so assertions can read its tokens. */
export const testTheme = createAppTheme('dark', 'base');

export function renderWithTheme(
  ui: ReactElement,
  options?: Omit<RenderOptions, 'wrapper'>
) {
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={testTheme}>{children}</ThemeProvider>
    ),
    ...options,
  });
}

export function renderWithProviders(
  ui: ReactElement,
  options?: { mocks?: Partial<MockApi>; config?: Partial<MockConfigData> } & Omit<RenderOptions, 'wrapper'>
) {
  const { config, ...renderOptions } = options ?? {};
  return render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider theme={testTheme}>
        <MockConfigProvider config={config}>
          {children}
        </MockConfigProvider>
      </ThemeProvider>
    ),
    ...renderOptions,
  });
}