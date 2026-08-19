import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { api } from '../api';
import type { Dock, GitRepository, SyncItem, SyncTask, Settings } from '../domain';

interface ConfigState {
  docks: Dock[];
  repositories: GitRepository[];
  syncItems: SyncItem[];
  syncTasks: SyncTask[];
  settings: Settings | null;

  selectedDock: string | null;
  selectedRepo: string | null;
  selectedSyncItem: string | null;

  setSelectedDock: (id: string | null) => void;
  setSelectedRepo: (id: string | null) => void;
  setSelectedSyncItem: (id: string | null) => void;

  refresh: () => Promise<void>;
  refreshRepositories: (dockId?: string) => Promise<void>;
  refreshSyncItems: (dockId?: string, repoId?: string) => Promise<void>;
  refreshSyncTasks: (itemId: string) => Promise<void>;
}

const ConfigContext = createContext<ConfigState | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [docks, setDocks] = useState<Dock[]>([]);
  const [repositories, setRepositories] = useState<GitRepository[]>([]);
  const [syncItems, setSyncItems] = useState<SyncItem[]>([]);
  const [syncTasks, setSyncTasks] = useState<SyncTask[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [selectedDock, setSelectedDock] = useState<string | null>(null);
  const [selectedRepo, setSelectedRepo] = useState<string | null>(null);
  const [selectedSyncItem, setSelectedSyncItem] = useState<string | null>(null);

  const refresh = async () => {
    const [d, s] = await Promise.all([api.listDocks(), api.getSettings()]);
    setDocks(d);
    setSettings(s);
    if (d.length > 0 && !selectedDock) {
      setSelectedDock(d[0].id);
      await refreshRepositories(d[0].id);
    }
  };

  const refreshRepositories = async (dockId?: string) => {
    const id = dockId || selectedDock || undefined;
    const repos = await api.listRepositories(id);
    setRepositories(repos);
    if (repos.length > 0 && !selectedRepo) {
      setSelectedRepo(repos[0].id);
      await refreshSyncItems(id, repos[0].id);
    } else {
      setSyncItems([]);
    }
  };

  const refreshSyncItems = async (dockId?: string, repoId?: string) => {
    const dId = dockId || selectedDock || undefined;
    const rId = repoId || selectedRepo || undefined;
    const items = await api.listSyncItems({ dock_id: dId, repo_id: rId });
    setSyncItems(items);
  };

  const refreshSyncTasks = async (itemId: string) => {
    const tasks = await api.listSyncTasks(itemId);
    setSyncTasks(tasks);
  };

  useEffect(() => { refresh(); }, []);

  return (
    <ConfigContext.Provider value={{
      docks, repositories, syncItems, syncTasks, settings,
      selectedDock, selectedRepo, selectedSyncItem,
      setSelectedDock: (id) => {
        setSelectedDock(id);
        setSelectedRepo(null);
        setSelectedSyncItem(null);
        setSyncItems([]);
        setSyncTasks([]);
        if (id) refreshRepositories(id);
      },
      setSelectedRepo: (id) => {
        setSelectedRepo(id);
        setSelectedSyncItem(null);
        setSyncTasks([]);
        if (id && selectedDock) refreshSyncItems(selectedDock, id);
      },
      setSelectedSyncItem: (id) => {
        setSelectedSyncItem(id);
        if (id) refreshSyncTasks(id);
      },
      refresh, refreshRepositories, refreshSyncItems, refreshSyncTasks,
    }}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error('useConfig must be used within ConfigProvider');
  return ctx;
}
