import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, render, screen, fireEvent, act } from '@testing-library/react';
import type { ComponentProps, ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DndContext } from '@dnd-kit/core';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { ConfigProvider, useConfig } from '../context/ConfigContext';
import {
  DockBar,
  isDockBarVisible,
  DOCK_DROP_LANDING_MS,
  DOCK_DROP_RING_OUTSET_PX,
  DOCK_ICON_GAP_PX,
  DOCK_ICON_MAX_SCALE,
  DOCK_ICON_MIN_CLEARANCE_PX,
  DOCK_ICON_SETTLED_SCALE,
  DOCK_ICON_SIZE,
  dockIconHoverClearancePx,
} from '../components/DockBar';
import { translations } from '../i18n';
import type { DockListItem } from '../domain';

const testTheme = createAppTheme('light', 'base');

/**
 * `useDndContext` reads the real DndContext unless a test sets an override,
 * which is how the "drag hovers the bar background" state is simulated.
 */
let mockDndContextOverride: unknown = null;
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>();
  return {
    ...actual,
    useDndContext: () => mockDndContextOverride ?? actual.useDndContext(),
  };
});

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

const DOCKS: DockListItem[] = [
  {
    id: 'dock-1',
    name: 'Alpha',
    root_path: '/data/alpha',
    naming_strategy: 'mirror',
    default_proxy: null,
    default_sync_frequency: null,
    scheduler_enabled: true,
    created_at: '2026-01-01T00:00:00Z',
    total_size: 1024,
  },
  {
    id: 'dock-2',
    name: 'Beta',
    root_path: '/data/beta',
    naming_strategy: 'mirror',
    default_proxy: null,
    default_sync_frequency: null,
    scheduler_enabled: false,
    created_at: '2026-01-02T00:00:00Z',
    total_size: 2048,
  },
];

/** min-width queries control the isDesktop breakpoint; dark-mode query stays off. */
function mockMatchMedia(desktop: boolean) {
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: desktop && query.includes('min-width'),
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

/** This environment's built-in localStorage is non-functional; use an in-memory store. */
function stubLocalStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
    clear: () => { store.clear(); },
  });
}

function createConfigWrapper() {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <ConfigProvider>{children}</ConfigProvider>
  );
  Wrapper.displayName = 'Wrapper';
  return Wrapper;
}

function renderPersistentDockBar() {
  let pathname = '/repositories';
  const LocationProbe = () => {
    const location = useLocation();
    pathname = location.pathname;
    return null;
  };
  const { container } = render(
    <ThemeProvider theme={testTheme}>
      <MemoryRouter initialEntries={['/repositories']}>
        <LocationProbe />
        <DndContext>
          <DockBar docks={DOCKS} t={(key) => key} />
        </DndContext>
      </MemoryRouter>
    </ThemeProvider>,
  );
  return { container, getPathname: () => pathname };
}

/** The parent element of the dock icons is the dock bar itself. */
function dockBarElement(): HTMLElement {
  const bar = screen.getByRole('button', { name: 'Alpha' }).parentElement;
  if (!bar) throw new Error('dock bar not rendered');
  return bar;
}

/** Renders the bar with real English strings so interpolated text can be asserted. */
function renderDockBar(props: Partial<ComponentProps<typeof DockBar>> = {}) {
  const ui = (current: Partial<ComponentProps<typeof DockBar>>) => (
    <ThemeProvider theme={testTheme}>
      <MemoryRouter>
        <DndContext>
          <DockBar docks={DOCKS} t={(key) => translations.en[key]} {...current} />
        </DndContext>
      </MemoryRouter>
    </ThemeProvider>
  );
  const view = render(ui(props));
  return { ...view, rerenderBar: (next: Partial<ComponentProps<typeof DockBar>>) => view.rerender(ui(next)) };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mockDndContextOverride = null;
});

beforeEach(() => {
  mockMatchMedia(true);
  stubLocalStorage();
});

describe('isDockBarVisible', () => {
  it('shows the bar during a repo drag even when the preference is off', () => {
    expect(isDockBarVisible({ useDockBar: false, activeDragItem: { type: 'repo' } })).toBe(true);
  });

  it('shows the bar persistently when the preference is on', () => {
    expect(isDockBarVisible({ useDockBar: true, activeDragItem: null })).toBe(true);
  });

  it('shows the bar when both the preference is on and a repo drag is active', () => {
    expect(isDockBarVisible({ useDockBar: true, activeDragItem: { type: 'repo' } })).toBe(true);
  });

  it('hides the bar when the preference is off and no drag is active', () => {
    expect(isDockBarVisible({ useDockBar: false, activeDragItem: null })).toBe(false);
  });

  it('a dock drag alone does not force the bar when the preference is off', () => {
    expect(isDockBarVisible({ useDockBar: false, activeDragItem: { type: 'dock' } })).toBe(false);
  });

  it('stays visible while a drop is settling although the drag has ended', () => {
    expect(isDockBarVisible({
      useDockBar: false,
      activeDragItem: null,
      dockDrop: { status: 'settling', dockId: 'dock-1' },
    })).toBe(true);
  });

  it('stays visible during the grace window after a drop that moved nothing', () => {
    expect(isDockBarVisible({
      useDockBar: false,
      activeDragItem: null,
      dockDrop: { status: 'grace', dockId: null },
    })).toBe(true);
  });

  it('stays visible while the landing confirmation outlives its request', () => {
    expect(isDockBarVisible({
      useDockBar: false,
      activeDragItem: null,
      dockDrop: { status: 'landing', dockId: 'dock-1' },
    })).toBe(true);
  });

  it('is hidden again once the drop is idle', () => {
    expect(isDockBarVisible({
      useDockBar: false,
      activeDragItem: null,
      dockDrop: { status: 'idle', dockId: null },
    })).toBe(false);
  });
});

describe('useDockBar default value migration', () => {
  it('defaults to false when localStorage has no value (fresh install)', () => {
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    expect(result.current.useDockBar).toBe(false);
  });

  it('honors an explicitly persisted false (legacy opt-out)', () => {
    localStorage.setItem('repoharbor:useDockBar', 'false');
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    expect(result.current.useDockBar).toBe(false);
  });

  it('honors an explicitly persisted true', () => {
    localStorage.setItem('repoharbor:useDockBar', 'true');
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    expect(result.current.useDockBar).toBe(true);
  });

  it('honors a legacy unprefixed false key', () => {
    localStorage.setItem('useDockBar', 'false');
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    expect(result.current.useDockBar).toBe(false);
  });

  it('persists an explicit choice via setUseDockBar', () => {
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    act(() => {
      result.current.setUseDockBar(false);
    });
    expect(result.current.useDockBar).toBe(false);
    expect(localStorage.getItem('repoharbor:useDockBar')).toBe('false');
  });
});

describe('DockBar persistent rendering (no active drag)', () => {
  it('renders dock icons and hides the drag hint at rest', () => {
    renderPersistentDockBar();
    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Beta' })).toBeInTheDocument();
    // The drag hint is a drag-time affordance cue; at rest it must not show.
    expect(screen.queryByText('dockBarDragHint')).not.toBeInTheDocument();
  });

  it('navigates to the dock center when a persistent icon is clicked', () => {
    const { getPathname } = renderPersistentDockBar();
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(getPathname()).toBe('/docks/dock-1');
  });

  it('renders nothing on narrow screens (desktop-only persistence)', () => {
    mockMatchMedia(false);
    renderPersistentDockBar();
    // The DndContext wrapper itself stays in the DOM; the dock bar must not.
    expect(screen.queryByRole('button', { name: 'Alpha' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Beta' })).not.toBeInTheDocument();
  });
});

describe('DockBar drop landing feedback (T18)', () => {
  it('keeps the drop target marked and shows the in-progress hint while the migration runs', () => {
    renderDockBar({ dockDrop: { status: 'settling', dockId: 'dock-1' } });

    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('data-drop-state', 'settling');
    expect(screen.getByRole('button', { name: 'Beta' })).not.toHaveAttribute('data-drop-state');
    // The in-progress hint names the dock that received the drop and is
    // announced to assistive technology. (DndContext renders its own hidden
    // live region, so the hint is located by its text.)
    const hint = screen.getByText('Moving sync items to Alpha...');
    expect(hint).toHaveAttribute('role', 'status');
    expect(hint).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByText('dockBarDragHint')).not.toBeInTheDocument();
  });

  it('returns the icons to rest once the drop has settled', () => {
    const { rerenderBar } = renderDockBar({ dockDrop: { status: 'settling', dockId: 'dock-2' } });
    expect(screen.getByRole('button', { name: 'Beta' })).toHaveAttribute('data-drop-state', 'settling');
    expect(screen.getByText('Moving sync items to Beta...')).toBeInTheDocument();

    rerenderBar({ dockDrop: { status: 'idle', dockId: null } });

    expect(screen.getByRole('button', { name: 'Beta' })).not.toHaveAttribute('data-drop-state');
    expect(screen.queryByText(/^Moving sync items to/)).not.toBeInTheDocument();
  });

  it('keeps the landing highlight but ends the in-progress hint once the request is over', () => {
    renderDockBar({ dockDrop: { status: 'landing', dockId: 'dock-1' } });

    // The target still shows where the repository landed...
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('data-drop-state', 'settling');
    expect(screen.getByRole('button', { name: 'Beta' })).not.toHaveAttribute('data-drop-state');
    // ...but nothing is in flight any more.
    expect(screen.queryByText(/^Moving sync items to/)).not.toBeInTheDocument();
  });

  it('drops the landing highlight when the bar enters its grace window', () => {
    const { rerenderBar } = renderDockBar({ dockDrop: { status: 'landing', dockId: 'dock-1' } });
    expect(screen.getByRole('button', { name: 'Alpha' })).toHaveAttribute('data-drop-state', 'settling');

    rerenderBar({ dockDrop: { status: 'grace', dockId: null } });

    expect(screen.getByRole('button', { name: 'Alpha' })).not.toHaveAttribute('data-drop-state');
  });

  it('plays the landing confirmation for about 300 milliseconds', () => {
    expect(DOCK_DROP_LANDING_MS).toBeGreaterThanOrEqual(250);
    expect(DOCK_DROP_LANDING_MS).toBeLessThanOrEqual(350);
  });
});

describe('DockBar background hover cue (IN-29)', () => {
  const repoDrag = { active: { id: 'repo-1', data: { current: { type: 'repo' } } } };

  it('marks the bar as "not a target" while the drag hovers the gaps between icons', () => {
    mockDndContextOverride = {
      ...repoDrag,
      over: { id: 'dock-bar-drop-zone', data: { current: { type: 'dock' } } },
    };
    renderDockBar();
    expect(dockBarElement()).toHaveAttribute('data-drop-zone-over', 'true');
  });

  it('does not mark a miss while the drag hovers a dock icon', () => {
    mockDndContextOverride = {
      ...repoDrag,
      over: { id: 'dock-drop-bar-dock-1', data: { current: { type: 'dock', dockId: 'dock-1' } } },
    };
    renderDockBar();
    expect(dockBarElement()).not.toHaveAttribute('data-drop-zone-over');
  });

  it('does not mark a miss when no repository drag is in progress', () => {
    mockDndContextOverride = {
      active: null,
      over: { id: 'dock-bar-drop-zone', data: { current: { type: 'dock' } } },
    };
    renderDockBar();
    expect(dockBarElement()).not.toHaveAttribute('data-drop-zone-over');
  });
});

describe('DockBar pin action (UF-28)', () => {
  it('offers the pin only while the bar is not persistent and reports the click', () => {
    const onPin = vi.fn();
    const { rerenderBar } = renderDockBar({ onPin });

    fireEvent.click(screen.getByRole('button', { name: translations.en.dockBarPinAction }));
    expect(onPin).toHaveBeenCalledTimes(1);

    // Persistent bar: nothing left to pin.
    rerenderBar({});
    expect(screen.queryByRole('button', { name: translations.en.dockBarPinAction })).not.toBeInTheDocument();
  });
});

describe('DockBar icon spacing (VI-33)', () => {
  it('keeps at least 4px between a magnified icon and its neighbours', () => {
    expect(DOCK_ICON_MAX_SCALE).toBeGreaterThan(1);
    // Counting the drop-target outline the magnified icon paints around itself.
    expect(dockIconHoverClearancePx(DOCK_ICON_MAX_SCALE)).toBeGreaterThanOrEqual(DOCK_ICON_MIN_CLEARANCE_PX);
    // The layout gap the bar really applies is the one the clearance is based on.
    renderDockBar();
    expect(getComputedStyle(dockBarElement()).gap).toBe(`${DOCK_ICON_GAP_PX}px`);
  });

  it('counts the outline, which a narrower gap would not have covered', () => {
    expect(dockIconHoverClearancePx(DOCK_ICON_MAX_SCALE, DOCK_ICON_GAP_PX, DOCK_ICON_SIZE, 0))
      .toBeGreaterThan(dockIconHoverClearancePx(DOCK_ICON_MAX_SCALE));
    expect(dockIconHoverClearancePx(DOCK_ICON_MAX_SCALE, 12)).toBeLessThan(DOCK_ICON_MIN_CLEARANCE_PX);
  });

  it('keeps the landing ring of a settling icon clear of its neighbours', () => {
    expect(
      dockIconHoverClearancePx(DOCK_ICON_SETTLED_SCALE, DOCK_ICON_GAP_PX, DOCK_ICON_SIZE, DOCK_DROP_RING_OUTSET_PX),
    ).toBeGreaterThanOrEqual(DOCK_ICON_MIN_CLEARANCE_PX);
  });
});
