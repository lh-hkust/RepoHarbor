import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, render, screen, fireEvent, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DndContext } from '@dnd-kit/core';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { ConfigProvider, useConfig } from '../context/ConfigContext';
import { DockBar, isDockBarVisible } from '../components/DockBar';
import type { DockListItem } from '../domain';

const testTheme = createAppTheme('light', 'base');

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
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
});

describe('useDockBar default value migration', () => {
  it('defaults to true when localStorage has no value (fresh install)', () => {
    const { result } = renderHook(() => useConfig(), { wrapper: createConfigWrapper() });
    expect(result.current.useDockBar).toBe(true);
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
