import { createContext, useContext } from 'react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { DockListItem, RepositoryListItem, SyncItem, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';

export interface MockConfigData {
  docks: DockListItem[];
  repositories: RepositoryListItem[];
  syncItems: SyncItem[];
  syncTasks: SyncTask[];
  settings: Settings | null;
  schedulerStatus: SchedulerStatus | null;
  selectedRepo: string | null;
  selectedSyncItem: string | null;
  lang: Lang;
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
    lang: 'en',
    ...overrides,
  };
}

interface MockConfigContextValue extends MockConfigData {
  setSelectedRepo: (id: string | null) => void;
  setSelectedSyncItem: (id: string | null) => void;
  refresh: () => Promise<void>;
  refreshRepositories: () => Promise<void>;
  refreshSyncItems: (repoId?: string) => Promise<void>;
  refreshSyncTasks: (itemId: string) => Promise<void>;
  refreshScheduler: () => Promise<void>;
  updateSyncItemState: (itemId: string, currentState: string) => void;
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

  const value: MockConfigContextValue = {
    ...data,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshSyncTasks: vi.fn().mockResolvedValue(undefined),
    refreshScheduler: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
    setLang: vi.fn(),
    t,
  };

  return (
    <MockConfigContext.Provider value={value}>
      {children}
    </MockConfigContext.Provider>
  );
}

export function useMockConfig() {
  const ctx = useContext(MockConfigContext);
  if (!ctx) throw new Error('useMockConfig must be used within MockConfigProvider');
  return ctx;
}

export { MockConfigContext };
