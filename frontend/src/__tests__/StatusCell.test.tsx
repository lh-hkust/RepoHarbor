import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';

function mockMatchMedia(prefersLight: boolean = false) {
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
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia(false);
});

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        statusSuccess: 'Success',
        statusPending: 'Pending',
        statusCancelled: 'Cancelled',
        statusFailed: 'Failed',
        statusRunning: 'Running',
        statusInterrupted: 'Interrupted',
      };
      return map[key] || key;
    },
  }),
}));

import { StatusCell } from '../components/StatusCell';

describe('StatusCell', () => {
  it('renders success status with label', () => {
    renderWithTheme(<StatusCell status="success" />);
    expect(screen.getByText('Success')).toBeInTheDocument();
  });

  it('renders pending status', () => {
    renderWithTheme(<StatusCell status="pending" />);
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('falls back to cancelled label for unknown status', () => {
    renderWithTheme(<StatusCell status="unknown" />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });
});
