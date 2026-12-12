import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { DockListItem, RepositoryListItem, SyncItem, SyncItemState, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';
import type { ColorMode, FontSize } from '../theme/index';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';

export interface MockConfigData {
  docks: DockListItem[];
  repositories: RepositoryListItem[];
  syncItems: SyncItem[];
  syncTasks: SyncTask[];
  settings: Settings | null;
  schedulerStatus: SchedulerStatus | null;
  selectedRepo: string | null;
  selectedSyncItem: string | null;
  allSyncItems: SyncItem[];
  allSyncItemsLoading: boolean;
  allSyncItemsError: string | null;
  lang: Lang;
  colorMode: ColorMode;
  fontSize: FontSize;
}

export function createMockConfig(overrides?: Partial<MockConfigData>): MockConfigData {
  return {
    docks: [],
    repositories: [],
    syncItems: [],
    syncTasks: [],
    settings: null,
    schedulerStatus: null,
    selectedRepo: null,
    selectedSyncItem: null,
    allSyncItems: [],
    allSyncItemsLoading: false,
    allSyncItemsError: null,
    lang: 'en',
    colorMode: 'dark',
    fontSize: 'base',
    ...overrides,
  };
}

interface MockConfigContextValue extends MockConfigData {
  setSelectedRepo: (id: string | null) => void;
  setSelectedSyncItem: (id: string | null) => void;
  refresh: () => Promise<void>;
  refreshRepositories: () => Promise<void>;
  refreshSyncItems: (repoId?: string) => Promise<void>;
  refreshAllSyncItems: () => Promise<void>;
  refreshSyncTasks: (itemId: string) => Promise<void>;
  refreshScheduler: () => Promise<void>;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey) => string;
}

const MockConfigContext = createContext<MockConfigContextValue | null>(null);

export interface MockConfigProviderProps {
  children: ReactNode;
  config?: Partial<MockConfigData>;
}

export function MockConfigProvider({ children, config }: MockConfigProviderProps) {
  const data = createMockConfig(config);

  const t = vi.fn((key: TranslationKey) => key) as (key: TranslationKey) => string;

  const value: ConfigState = {
    ...data,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshSyncTasks: vi.fn().mockResolvedValue(undefined),
    refreshScheduler: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
    startupError: null,
    retryStartup: vi.fn().mockResolvedValue(undefined),
    setLang: vi.fn(),
    t,
    resolvedLang: data.lang === 'zh' ? 'zh' : 'en',
    setColorMode: vi.fn(),
    setFontSize: vi.fn(),
    toggleColorMode: vi.fn(),
    customColors: null,
    setCustomColors: vi.fn(),
    clearCustomColors: vi.fn(),
    useDockBar: false,
    setUseDockBar: vi.fn(),
    dockBarPromptShown: false,
    setDockBarPromptShown: vi.fn(),
  };

  return (
    <ConfigContext.Provider value={value}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useMockConfig() {
  const ctx = useContext(MockConfigContext);
  if (!ctx) throw new Error('useMockConfig must be used within MockConfigProvider');
  return ctx;
}

export { MockConfigContext };