import { createContext, useContext, useState, useEffect, useMemo, useCallback, ReactNode } from 'react';
import { api } from '../api';
import { logger } from '../utils/logger';
import type { DockListItem, RepositoryListItem, SyncItem, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';
import { getTranslator } from '../i18n';
import { useColorMode } from './ColorModeContext';

export type View = 'dashboard' | 'repositories' | 'sync-items' | 'tasks' | 'settings';

interface ConfigState {
  docks: DockListItem[];
  repositories: RepositoryListItem[];
  syncItems: SyncItem[];
  allSyncItems: SyncItem[];
  allSyncItemsLoading: boolean;
  allSyncItemsError: string | null;
  syncTasks: SyncTask[];
  settings: Settings | null;
  schedulerStatus: SchedulerStatus | null;

  selectedRepo: string | null;
  selectedSyncItem: string | null;

  setSelectedRepo: (id: string | null) => void;
  setSelectedSyncItem: (id: string | null) => void;

  refresh: () => Promise<void>;
  refreshRepositories: () => Promise<void>;
  refreshSyncItems: (repoId?: string) => Promise<void>;
  refreshAllSyncItems: () => Promise<void>;
  refreshSyncTasks: (itemId: string) => Promise<void>;
  refreshScheduler: () => Promise<void>;
  updateSyncItemState: (itemId: string, currentState: string) => void;

  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey) => string;

  useDockBar: boolean;
  setUseDockBar: (value: boolean) => void;
  dockBarPromptShown: boolean;
  setDockBarPromptShown: (value: boolean) => void;
}

const ConfigContext = createContext<ConfigState | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [docks, setDocks] = useState<DockListItem[]>([]);
  const [repositories, setRepositories] = useState<RepositoryListItem[]>([]);
  const [syncItems, setSyncItems] = useState<SyncItem[]>([]);
  const [allSyncItems, setAllSyncItems] = useState<SyncItem[]>([]);
  const [allSyncItemsLoading, setAllSyncItemsLoading] = useState(false);
  const [allSyncItemsError, setAllSyncItemsError] = useState<string | null>(null);
  const [syncTasks, setSyncTasks] = useState<SyncTask[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [selectedSyncItem, setSelectedSyncItem] = useState<string | null>(null);
  const [lang, setLangState] = useState<Lang>('en');
  const [useDockBar, setUseDockBarState] = useState(() => localStorage.getItem('useDockBar') === 'true');
  const [dockBarPromptShown, setDockBarPromptShownState] = useState(() => localStorage.getItem('dockBarPromptShown') === 'true');

  const { setColorMode, setFontSize } = useColorMode();

  const t = useMemo(() => getTranslator(lang), [lang]);

  const refreshRepositories = useCallback(async () => {
    const repos = await api.listRepositories();
    setRepositories(repos);
  }, []);

  const refreshScheduler = useCallback(async () => {
    try {
      const status = await api.getSchedulerStatus();
      setSchedulerStatus(status);
    } catch {
      setSchedulerStatus(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    const [d, s] = await Promise.all([api.listDocks(), api.getSettings()]);
    setDocks(d);
    setSettings(s);
    if (s.language) {
      setLangState(s.language as Lang);
      localStorage.setItem('lang', s.language);
    }
    await Promise.all([refreshRepositories(), refreshScheduler()]);
  }, [refreshRepositories, refreshScheduler]);

  const refreshSyncItems = useCallback(async (repoId?: string) => {
    const rId = repoId || selectedRepo || undefined;
    if (!rId) { setSyncItems([]); return; }
    const items = await api.listSyncItems({ repo_id: rId });
    setSyncItems(items);
  }, [selectedRepo]);

  const refreshAllSyncItems = useCallback(async () => {
    setAllSyncItemsLoading(true);
    setAllSyncItemsError(null);
    try {
      const items = await api.listSyncItems();
      setAllSyncItems(items);
    } catch (e) {
      setAllSyncItemsError(e instanceof Error ? e.message : String(e));
    } finally {
      setAllSyncItemsLoading(false);
    }
  }, []);

  const refreshSyncTasks = useCallback(async (itemId: string) => {
    const tasks = await api.listSyncTasks(itemId);
    setSyncTasks(tasks);
  }, []);

  const updateSyncItemState = useCallback((itemId: string, currentState: string) => {
    setSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
    setAllSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
  }, []);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    localStorage.setItem('lang', l);
    api.updateSettings({ language: l }).catch((e) => { logger.warn('config: language update failed:', e); });
  }, []);

  const setUseDockBar = useCallback((value: boolean) => {
    setUseDockBarState(value);
    localStorage.setItem('useDockBar', String(value));
  }, []);

  const setDockBarPromptShown = useCallback((value: boolean) => {
    setDockBarPromptShownState(value);
    localStorage.setItem('dockBarPromptShown', String(value));
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem('lang') as Lang | null;
    if (saved === 'en' || saved === 'zh') setLangState(saved);
    refresh();
  }, []);

  useEffect(() => {
    if (settings?.theme === 'dark' || settings?.theme === 'light') {
      setColorMode(settings.theme);
    }
  }, [settings?.theme, setColorMode]);

  useEffect(() => {
    const fs = settings?.font_size;
    if (fs === 'small' || fs === 'base' || fs === 'large') {
      setFontSize(fs);
    } else if (fs === 'medium') {
      setFontSize('base');
    }
  }, [settings?.font_size, setFontSize]);

  const value = useMemo(() => ({
    docks, repositories, syncItems, allSyncItems, allSyncItemsLoading, allSyncItemsError, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem,
    setSelectedRepo: (id: string | null) => {
      setSelectedRepo(id);
      setSelectedSyncItem(null);
      setSyncTasks([]);
      if (id) refreshSyncItems(id);
    },
    setSelectedSyncItem: (id: string | null) => {
      setSelectedSyncItem(id);
      if (id) refreshSyncTasks(id);
    },
    refresh, refreshRepositories, refreshSyncItems, refreshAllSyncItems, refreshSyncTasks, refreshScheduler,
    updateSyncItemState,
    lang, setLang, t,
    useDockBar, setUseDockBar, dockBarPromptShown, setDockBarPromptShown,
  }), [
    docks, repositories, syncItems, allSyncItems, allSyncItemsLoading, allSyncItemsError, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem, lang, t,
    useDockBar, dockBarPromptShown,
    refresh, refreshRepositories, refreshSyncItems, refreshAllSyncItems, refreshSyncTasks,
    refreshScheduler, updateSyncItemState, setLang, setUseDockBar, setDockBarPromptShown,
  ]);

  return (
    <ConfigContext.Provider value={value}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error('useConfig must be used within ConfigProvider');
  return ctx;
}
