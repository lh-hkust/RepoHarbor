import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { useTheme } from '@mui/material/styles';
import { renderWithTheme } from '../test-utils';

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

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  mockMatchMedia(false);
});

describe('renderWithTheme', () => {
  it('should render component within MUI ThemeProvider with dark mode', () => {
    function TestComponent() {
      const theme = useTheme();
      return <div data-testid="mode">{theme.palette.mode}</div>;
    }

    renderWithTheme(<TestComponent />);

    expect(screen.getByTestId('mode').textContent).toBe('dark');
  });
});
