import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { api } from '../api';
import type { RootDirectory, FolderGroup, SyncItem, Settings } from '../domain';

interface ConfigState {
  roots: RootDirectory[];
  groups: FolderGroup[];
  items: SyncItem[];
  settings: Settings | null;
  selectedRoot: string | null;
  selectedGroup: string | null;
  setSelectedRoot: (id: string | null) => void;
  setSelectedGroup: (id: string | null) => void;
  refresh: () => Promise<void>;
  refreshItems: (filter?: { root_id?: string; folder_group?: string; status?: string }) => Promise<void>;
}

const ConfigContext = createContext<ConfigState | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [roots, setRoots] = useState<RootDirectory[]>([]);
  const [groups] = useState<FolderGroup[]>([]);
  const [items, setItems] = useState<SyncItem[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [selectedRoot, setSelectedRoot] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

  const refresh = async () => {
    const [r, s] = await Promise.all([api.listRoots(), api.getSettings()]);
    setRoots(r);
    setSettings(s);
    await refreshItems();
  };

  const refreshItems = async (filter?: { root_id?: string; folder_group?: string; status?: string }) => {
    const items = await api.listItems(filter);
    setItems(items);
  };

  useEffect(() => { refresh(); refreshItems(); }, []);

  return (
    <ConfigContext.Provider value={{ roots, groups, items, settings, selectedRoot, selectedGroup, setSelectedRoot, setSelectedGroup, refresh, refreshItems }}>
      {children}
    </ConfigContext.Provider>
  );
}

export function useConfig() {
  const ctx = useContext(ConfigContext);
  if (!ctx) throw new Error('useConfig must be used within ConfigProvider');
  return ctx;
}
