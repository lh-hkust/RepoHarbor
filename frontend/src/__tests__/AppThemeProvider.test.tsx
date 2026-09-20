import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { useTheme } from '@mui/material/styles';
import { AppThemeProvider } from '../components/AppThemeProvider';
import { useColorMode } from '../context/ColorModeContext';
import { ConfigProvider } from '../context/ConfigContext';

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({}),
    listDocks: vi.fn().mockResolvedValue([]),
    listRepositories: vi.fn().mockResolvedValue([]),
    listSyncItems: vi.fn().mockResolvedValue([]),
    listSyncTasks: vi.fn().mockResolvedValue([]),
    getSchedulerStatus: vi.fn().mockResolvedValue(null),
  },
}));

function mockMatchMedia(prefersLight: boolean) {
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('light') ? prefersLight : !prefersLight,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('matchMedia', matchMediaMock);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-font-size');
  try { localStorage.clear(); } catch { /* ignore */ }
});

beforeEach(() => {
  mockMatchMedia(false);
});

function TestChild() {
  const { colorMode, fontSize } = useColorMode();
  const theme = useTheme();
  return (
    <div>
      <span data-testid="color-mode">{colorMode}</span>
      <span data-testid="font-size">{fontSize}</span>
      <span data-testid="palette-mode">{theme.palette.mode}</span>
    </div>
  );
}

describe('AppThemeProvider', () => {
  it('renders children', () => {
    const { getByTestId } = render(
      <ConfigProvider>
        <AppThemeProvider>
          <div data-testid="child">Hello</div>
        </AppThemeProvider>
      </ConfigProvider>
    );
    expect(getByTestId('child')).toBeDefined();
  });

  it('provides useColorMode to children', () => {
    const { getByTestId } = render(
      <ConfigProvider>
        <AppThemeProvider>
          <TestChild />
        </AppThemeProvider>
      </ConfigProvider>
    );
    expect(getByTestId('color-mode').textContent).toBe('dark');
  });

  it('provides a valid MUI theme with palette.mode dark by default in jsdom', () => {
    const { getByTestId } = render(
      <ConfigProvider>
        <AppThemeProvider>
          <TestChild />
        </AppThemeProvider>
      </ConfigProvider>
    );
    expect(getByTestId('palette-mode').textContent).toBe('dark');
  });

  it('provides a valid MUI theme with palette.mode light when prefers-color-scheme is light', () => {
    mockMatchMedia(true);
    const { getByTestId } = render(
      <ConfigProvider>
        <AppThemeProvider>
          <TestChild />
        </AppThemeProvider>
      </ConfigProvider>
    );
    expect(getByTestId('palette-mode').textContent).toBe('light');
  });
});