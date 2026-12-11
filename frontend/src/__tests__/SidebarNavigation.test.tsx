import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { Sidebar } from '../components/Sidebar';
import { translations } from '../i18n';
import type { DockListItem } from '../domain';

const testTheme = createAppTheme('light', 'base');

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

vi.mock('../api', () => ({
  api: {
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: true }),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    lang: 'en',
    setLang: vi.fn(),
    docks: DOCKS,
    repositories: [],
    refresh: vi.fn(),
    schedulerStatus: { enabled: true },
    refreshScheduler: vi.fn(),
  }),
}));

vi.mock('../context/ColorModeContext', () => ({
  useColorMode: () => ({ toggleColorMode: vi.fn(), colorMode: 'light' }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
}));

function mockMatchMedia() {
  // Desktop-ish: neither down('md') nor down('lg') match.
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: false,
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

function renderSidebar() {
  return render(
    <ThemeProvider theme={testTheme}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Sidebar />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockMatchMedia();
});

describe('Sidebar is pure navigation (T15.3)', () => {
  it('does not render the dock list even when docks exist', () => {
    renderSidebar();
    expect(screen.queryByText('Alpha')).not.toBeInTheDocument();
    expect(screen.queryByText('Beta')).not.toBeInTheDocument();
  });

  it('does not render the removed dock-list section header', () => {
    renderSidebar();
    expect(screen.queryByText('docksSection')).not.toBeInTheDocument();
  });

  it('keeps the pure Docks navigation entry', () => {
    renderSidebar();
    expect(screen.getByText('navDocks')).toBeInTheDocument();
  });

  it('keeps the other sidebar chrome (app name, scheduler status)', () => {
    renderSidebar();
    expect(screen.getByText('appName')).toBeInTheDocument();
    expect(screen.getByText('schedulerStatus')).toBeInTheDocument();
  });
});

describe('sidebar tour anchors (Wave C onboarding)', () => {
  /** Returns the data-tour anchor of the navigation item whose link name is `label`. */
  function tourAnchor(label: string): string | null {
    const link = screen.getByRole('link', { name: label });
    return link.getAttribute('data-tour');
  }

  it('anchors the four guided-tour navigation entries with data-tour', () => {
    renderSidebar();

    expect(tourAnchor('navDocks')).toBe('nav-docks');
    expect(tourAnchor('navRepositories')).toBe('nav-repositories');
    expect(tourAnchor('navSyncItems')).toBe('nav-sync-items');
    expect(tourAnchor('navTaskHistory')).toBe('nav-tasks');
  });

  it('does not anchor the entries the baseline tour never points at', () => {
    renderSidebar();

    expect(tourAnchor('navDashboard')).toBeNull();
    expect(tourAnchor('navStorageStats')).toBeNull();
    expect(tourAnchor('navSettings')).toBeNull();
  });
});

describe('dock bar setting copy (T15.6)', () => {
  it('rewords the useDockBar label for the new always-on-bottom behavior', () => {
    expect(translations.en.useDockBar).toBe('Show bottom dock bar');
    expect(translations.zh.useDockBar).toBe('显示底部渡口栏');
  });

  it('describes the new behavior in the hint (always visible + drag overlay)', () => {
    expect(translations.en.dockBarSettingHint).toMatch(/bottom/i);
    expect(translations.en.dockBarSettingHint).toMatch(/drag/i);
    expect(translations.zh.dockBarSettingHint).toContain('常驻');
    expect(translations.zh.dockBarSettingHint).toContain('拖拽');
  });

  it('removes the stale useSidebar key from both languages', () => {
    expect(translations.en).not.toHaveProperty('useSidebar');
    expect(translations.zh).not.toHaveProperty('useSidebar');
  });
});

describe('T16 terminology unification', () => {
  it('removes the dead navSyncConfigurations key from both languages', () => {
    expect(translations.en).not.toHaveProperty('navSyncConfigurations');
    expect(translations.zh).not.toHaveProperty('navSyncConfigurations');
  });

  it('removes the dead navTasks key from both languages', () => {
    expect(translations.en).not.toHaveProperty('navTasks');
    expect(translations.zh).not.toHaveProperty('navTasks');
  });

  it('keeps the unified entity names in both languages', () => {
    expect(translations.en.navSyncItems).toBe('Sync Items');
    expect(translations.zh.navSyncItems).toBe('同步项');
    expect(translations.en.navTaskHistory).toBe('Task History');
    expect(translations.zh.navTaskHistory).toBe('任务历史');
  });

  it('sidebar labels the sync-items entry with navSyncItems', () => {
    renderSidebar();
    expect(screen.getByText('navSyncItems')).toBeInTheDocument();
    expect(screen.queryByText('navSyncConfigurations')).not.toBeInTheDocument();
    expect(screen.queryByText('navTasks')).not.toBeInTheDocument();
  });

  it('sidebar labels the tasks entry with navTaskHistory', () => {
    renderSidebar();
    expect(screen.getByText('navTaskHistory')).toBeInTheDocument();
  });

  it('adjacent nav icons are distinct: task history uses a non-circular icon', () => {
    renderSidebar();
    const syncItemsIcon = screen.getByTestId('SyncAltOutlinedIcon');
    const taskHistoryIcon = screen.getByTestId('HistoryOutlinedIcon');
    expect(syncItemsIcon).not.toBe(taskHistoryIcon);
    expect(screen.queryByTestId('SyncOutlinedIcon')).not.toBeInTheDocument();
  });

  it('shortcut help matches sidebar naming in both languages', () => {
    expect(translations.en.appShortcutDashboard).toBe('Go to Dashboard');
    expect(translations.zh.appShortcutDashboard).toBe('跳转到概览');
    expect(translations.en.appShortcutTasks).toBe('Go to Task History');
    expect(translations.zh.appShortcutTasks).toBe('跳转到任务历史');
  });
});
