import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import type { TaskEvent } from '../domain';

function mockMatchMedia() {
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
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
  }),
}));

import { SyncProgressBar } from '../components/SyncProgressBar';

describe('SyncProgressBar', () => {
  it('returns null when event is null', () => {
    const { container } = renderWithTheme(<SyncProgressBar event={null} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders task_started event with syncing label', () => {
    const event: TaskEvent = {
      type: 'task_started',
      task_id: 't1',
      dock_id: 'd1',
      item_id: 'i1',
      phase: 'clone',
    };
    renderWithTheme(<SyncProgressBar event={event} />);
    expect(screen.getByText('processing...')).toBeInTheDocument();
  });

  it('renders phase_change event with phase label', () => {
    const event: TaskEvent = {
      type: 'phase_change',
      task_id: 't1',
      dock_id: 'd1',
      item_id: 'i1',
      phase: 'compare',
      current: 0,
      total: 0,
    };
    renderWithTheme(<SyncProgressBar event={event} />);
    expect(screen.getByText('processing...')).toBeInTheDocument();
  });

  it('renders clone_progress event with determinate progress', () => {
    const event: TaskEvent = {
      type: 'clone_progress',
      task_id: 't1',
      dock_id: 'd1',
      item_id: 'i1',
      phase: 'clone',
      current: 50,
      total: 100,
    };
    renderWithTheme(<SyncProgressBar event={event} />);
    expect(screen.getByText(/cloning 50% \(50\/100\)/)).toBeInTheDocument();
  });

  it('renders task_completed event with syncing label (default fallback)', () => {
    const event: TaskEvent = {
      type: 'task_completed',
      task_id: 't1',
      dock_id: 'd1',
      item_id: 'i1',
      phase: 'clone',
    };
    renderWithTheme(<SyncProgressBar event={event} />);
    expect(screen.getByText('processing...')).toBeInTheDocument();
  });
});