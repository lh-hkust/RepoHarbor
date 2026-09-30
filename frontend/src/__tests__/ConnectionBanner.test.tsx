import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        reconnecting: 'Reconnecting...',
        serviceUnavailable: 'Service unavailable...',
        retryNow: 'Retry Now',
      };
      return map[key] || key;
    },
  }),
}));

import { ConnectionBanner } from '../components/ConnectionBanner';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('ConnectionBanner', () => {
  it('does not render when connected', () => {
    renderWithTheme(<ConnectionBanner state="connected" onRetry={() => {}} />);
    expect(screen.queryByText(/Reconnecting/)).not.toBeInTheDocument();
  });

  it('renders yellow banner when reconnecting', () => {
    renderWithTheme(<ConnectionBanner state="reconnecting" onRetry={() => {}} />);
    expect(screen.getByText(/Reconnecting/)).toBeInTheDocument();
  });

  it('renders red banner with retry button when lost', () => {
    renderWithTheme(<ConnectionBanner state="lost" onRetry={() => {}} />);
    expect(screen.getByText(/Service unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/Retry Now/)).toBeInTheDocument();
  });

  it('calls onRetry when retry button clicked', () => {
    const onRetry = vi.fn();
    renderWithTheme(<ConnectionBanner state="lost" onRetry={onRetry} />);
    screen.getByText(/Retry Now/).click();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
