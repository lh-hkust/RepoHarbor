import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import { declaredValue } from '../test-style';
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

  describe('progress-column stability', () => {
    // jsdom has no layout engine, so the fix is asserted through the style
    // declarations MUI/emotion actually attached: the readout must carry the
    // three properties that keep its box (and therefore the flex:1 bar's
    // right edge) geometrically stable while the text changes.
    const expectStableReadout = (readout: HTMLElement) => {
      // Same digit count (3% -> 4%): tabular digits keep each glyph's
      // advance fixed.
      expect(window.getComputedStyle(readout).fontVariantNumeric).toBe('tabular-nums');
      // Digit-count changes (9/400 -> 10/400) and label swaps
      // (Cloning -> Previewing): the reserved block width absorbs them.
      expect(declaredValue(readout, 'min-width')).toBe('28ch');
      // The right edge stays anchored; growth extends left, away from the
      // LinearProgress.
      expect(declaredValue(readout, 'text-align')).toBe('right');
    };

    it('pins the determinate readout to tabular digits, a reserved width and right alignment', () => {
      const event: TaskEvent = {
        type: 'clone_progress',
        task_id: 't1',
        dock_id: 'd1',
        item_id: 'i1',
        phase: 'clone',
        // 9/400 is one tick away from the 9 -> 10 digit-count growth.
        current: 9,
        total: 400,
      };
      renderWithTheme(<SyncProgressBar event={event} />);
      expectStableReadout(screen.getByText(/cloning 2% \(9\/400\)/));
    });

    it('keeps the same reserved style for the indeterminate processing readout', () => {
      // The indeterminate -> determinate switch must not reflow the block:
      // both states share the same reservation and alignment.
      const event: TaskEvent = {
        type: 'task_started',
        task_id: 't1',
        dock_id: 'd1',
        item_id: 'i1',
        phase: 'clone',
      };
      renderWithTheme(<SyncProgressBar event={event} />);
      expectStableReadout(screen.getByText('processing...'));
    });
  });
});