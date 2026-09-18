import { createContext, useContext, useState, useEffect, useMemo, ReactNode } from 'react';
import { api } from '../api';
import type { DockListItem, RepositoryListItem, SyncItem, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';
import { getTranslator } from '../i18n';
import { useColorMode } from './ColorModeContext';

export type View = 'dashboard' | 'repositories' | 'tasks' | 'settings';

interface ConfigState {
  docks: DockListItem[];
  repositories: RepositoryListItem[];
  syncItems: SyncItem[];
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
  refreshSyncTasks: (itemId: string) => Promise<void>;
  refreshScheduler: () => Promise<void>;
  updateSyncItemState: (itemId: string, currentState: string) => void;

  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: TranslationKey) => string;
}

const ConfigContext = createContext<ConfigState | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [docks, setDocks] = useState<DockListItem[]>([]);
  const [repositories, setRepositories] = useState<RepositoryListItem[]>([]);
  const [syncItems, setSyncItems] = useState<SyncItem[]>([]);
  const [syncTasks, setSyncTasks] = useState<SyncTask[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [selectedSyncItem, setSelectedSyncItem] = useState<string | null>(null);
  const [lang, setLangState] = useState<Lang>('en');

  const { setColorMode, setFontSize } = useColorMode();

  const t = getTranslator(lang);

  const refresh = async () => {
    const [d, s] = await Promise.all([api.listDocks(), api.getSettings()]);
    setDocks(d);
    setSettings(s);
    if (s.language) {
      setLangState(s.language as Lang);
      localStorage.setItem('lang', s.language);
    }
    await Promise.all([refreshRepositories(), refreshScheduler()]);
  };

  const refreshRepositories = async () => {
    const repos = await api.listRepositories();
    setRepositories(repos);
    if (repos.length > 0 && !selectedRepo) {
      setSelectedRepo(repos[0].id);
      await refreshSyncItems(repos[0].id);
    }
  };

  const refreshSyncItems = async (repoId?: string) => {
    const rId = repoId || selectedRepo || undefined;
    if (!rId) { setSyncItems([]); return; }
    const items = await api.listSyncItems({ repo_id: rId });
    setSyncItems(items);
  };

  const refreshSyncTasks = async (itemId: string) => {
    const tasks = await api.listSyncTasks(itemId);
    setSyncTasks(tasks);
  };

  const refreshScheduler = async () => {
    try {
      const status = await api.getSchedulerStatus();
      setSchedulerStatus(status);
    } catch {
      setSchedulerStatus(null);
    }
  };

  const updateSyncItemState = (itemId: string, currentState: string) => {
    setSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
  };

  const setLang = (l: Lang) => {
    setLangState(l);
    localStorage.setItem('lang', l);
    api.updateSettings({ language: l }).catch((e) => { console.error('language update failed:', e); });
  };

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
    docks, repositories, syncItems, syncTasks, settings, schedulerStatus,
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
    refresh, refreshRepositories, refreshSyncItems, refreshSyncTasks, refreshScheduler,
    updateSyncItemState,
    lang, setLang, t,
  }), [
    docks, repositories, syncItems, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem, lang, t,
    refresh, refreshRepositories, refreshSyncItems, refreshSyncTasks,
    refreshScheduler, updateSyncItemState, setLang,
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
