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
        statusAwaitingConfirmation: 'Awaiting Confirmation',
        statusPartial: 'Partial',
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

  // T9: checksum conflict decision states get their own labels instead of
  // masquerading as success/cancelled.
  it('renders awaiting_confirmation label (T9 conflict state)', () => {
    renderWithTheme(<StatusCell status="awaiting_confirmation" />);
    expect(screen.getByText('Awaiting Confirmation')).toBeInTheDocument();
  });

  it('renders partial label (T9 resolved-with-kept-files state)', () => {
    renderWithTheme(<StatusCell status="partial" />);
    expect(screen.getByText('Partial')).toBeInTheDocument();
  });

  // VI-12: the chip color must follow the canonical status -> semantic
  // color mapping (running=info, pending=warning, failed/interrupted=error,
  // cancelled=neutral) instead of per-component palettes.
  it.each([
    ['success', 'MuiChip-colorSuccess'],
    ['failed', 'MuiChip-colorError'],
    ['interrupted', 'MuiChip-colorError'],
    ['running', 'MuiChip-colorInfo'],
    ['pending', 'MuiChip-colorWarning'],
    ['cancelled', 'MuiChip-colorDefault'],
    ['awaiting_confirmation', 'MuiChip-colorWarning'],
    ['partial', 'MuiChip-colorWarning'],
  ])('maps status %s to chip color class %s (VI-12)', (status, colorClass) => {
    const { container } = renderWithTheme(<StatusCell status={status} />);
    const chip = container.querySelector('.MuiChip-root');
    expect(chip).toBeTruthy();
    expect(chip?.className.split(' ')).toContain(colorClass);
  });
});
