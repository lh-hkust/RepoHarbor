import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { logger } from '../utils/logger';
import type { DockListItem, RepositoryListItem, SyncItem, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';
import { getTranslator } from '../i18n';
import type { ColorMode, FontSize } from '../theme/index';

export type View = 'dashboard' | 'repositories' | 'sync-items' | 'tasks' | 'settings';

type AppLang = Lang | 'auto';

interface CustomColors {
  primary: string;
  secondary: string;
  background: string;
}

export interface ConfigState {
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

  lang: AppLang;
  setLang: (lang: AppLang) => void;
  t: (key: TranslationKey) => string;
  resolvedLang: 'en' | 'zh';

  colorMode: ColorMode;
  setColorMode: (mode: ColorMode) => void;
  fontSize: FontSize;
  setFontSize: (size: FontSize) => void;
  toggleColorMode: () => void;
  customColors: CustomColors | null;
  setCustomColors: (colors: CustomColors) => void;
  clearCustomColors: () => void;

  useDockBar: boolean;
  setUseDockBar: (value: boolean) => void;
  dockBarPromptShown: boolean;
  setDockBarPromptShown: (value: boolean) => void;
}

export const ConfigContext = createContext<ConfigState | null>(null);

function normalizeFontSize(value: string | undefined | null): FontSize {
  if (value === 'small' || value === 'base' || value === 'large') return value;
  if (value === 'medium') return 'base';
  return 'base';
}

function isLightColor(hex: string): boolean {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5;
}

function applyCustomThemeColors(colors: CustomColors) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--custom-primary', colors.primary);
  root.style.setProperty('--custom-secondary', colors.secondary);
  root.style.setProperty('--custom-background', colors.background);

  let styleEl = document.getElementById('custom-theme-override');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'custom-theme-override';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = `
    .MuiButton-containedPrimary { background-color: ${colors.primary} !important; }
    .MuiButton-outlinedPrimary { border-color: ${colors.primary} !important; color: ${colors.primary} !important; }
    .MuiButton-textPrimary { color: ${colors.primary} !important; }
    .MuiChip-colorPrimary { background-color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked { color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked .MuiSwitch-thumb { background-color: ${colors.primary} !important; }
    .MuiSwitch-colorPrimary.Mui-checked + .MuiSwitch-track { background-color: ${colors.primary} !important; }
    .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline { border-color: ${colors.primary} !important; box-shadow: 0 0 0 3px ${colors.primary}22 !important; }
    .MuiLinearProgress-barColorPrimary { background-color: ${colors.primary} !important; }
    .MuiTabs-indicator { background-color: ${colors.primary} !important; }
    .MuiListItemButton-root.Mui-selected { color: ${colors.primary} !important; }
    .MuiListItemButton-root.Mui-selected .MuiListItemIcon-root { color: ${colors.primary} !important; }
    body { background-color: ${colors.background} !important; }
  `;
}

function removeCustomThemeColors() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.removeProperty('--custom-primary');
  root.style.removeProperty('--custom-secondary');
  root.style.removeProperty('--custom-background');
  const styleEl = document.getElementById('custom-theme-override');
  if (styleEl) {
    styleEl.textContent = '';
  }
}

function detectSystemLang(): 'en' | 'zh' {
  if (typeof navigator === 'undefined') return 'en';
  const lang = navigator.language || navigator.languages?.[0] || 'en';
  return lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function safeLocalStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.getItem === 'function') {
      return window.localStorage.getItem(key);
    }
  } catch {
    // ignore
  }
  return null;
}

function safeLocalStorageSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.setItem === 'function') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore
  }
}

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
  const [useDockBar, setUseDockBarState] = useState(() => safeLocalStorageGet('useDockBar') === 'true');
  const [dockBarPromptShown, setDockBarPromptShownState] = useState(() => safeLocalStorageGet('dockBarPromptShown') === 'true');

  const [lang, setLangState] = useState<AppLang>(() => {
    const saved = safeLocalStorageGet('lang');
    if (saved === 'en' || saved === 'zh' || saved === 'auto') return saved as AppLang;
    return 'en';
  });

  const [resolvedLang, setResolvedLang] = useState<'en' | 'zh'>(() => {
    const saved = safeLocalStorageGet('lang');
    if (saved === 'auto') return detectSystemLang();
    if (saved === 'en' || saved === 'zh') return saved as 'en' | 'zh';
    return 'en';
  });

  const [colorMode, setColorModeState] = useState<ColorMode>(() => {
    const saved = safeLocalStorageGet('theme');
    if (saved === 'light' || saved === 'dark') return saved as ColorMode;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    return 'light';
  });

  const [fontSize, setFontSizeState] = useState<FontSize>(() => {
    const saved = safeLocalStorageGet('font_size');
    if (saved === 'small' || saved === 'base' || saved === 'large') return saved as FontSize;
    if (saved === 'medium') return 'base';
    return 'base';
  });

  const [customColors, setCustomColorsState] = useState<CustomColors | null>(null);

  const t = useMemo(() => getTranslator(resolvedLang), [resolvedLang]);

  const setColorMode = useCallback((mode: ColorMode) => {
    setColorModeState(mode);
  }, []);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
    api.updateSettings({ font_size: size }).catch(console.error);
  }, []);

  const setCustomColors = useCallback((colors: CustomColors) => {
    setCustomColorsState(colors);
    applyCustomThemeColors(colors);
    setColorModeState(isLightColor(colors.background) ? 'light' : 'dark');
  }, []);

  const clearCustomColors = useCallback(() => {
    setCustomColorsState(null);
    removeCustomThemeColors();
  }, []);

  const toggleColorMode = useCallback(() => {
    setColorModeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      api.updateSettings({ theme: next }).catch(console.error);
      removeCustomThemeColors();
      setCustomColorsState(null);
      return next;
    });
  }, []);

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

  const refreshScheduler = useCallback(async () => {
    try {
      const status = await api.getSchedulerStatus();
      setSchedulerStatus(status);
    } catch {
      setSchedulerStatus(null);
    }
  }, []);

  const updateSyncItemState = useCallback((itemId: string, currentState: string) => {
    setSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
    setAllSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
  }, []);

  const refreshSyncItems = useCallback(async (repoId?: string) => {
    const rId = repoId || selectedRepo || undefined;
    if (!rId) { setSyncItems([]); return; }
    const items = await api.listSyncItems({ repo_id: rId });
    setSyncItems(items);
  }, [selectedRepo]);

  const refreshRepositories = useCallback(async () => {
    const repos = await api.listRepositories();
    setRepositories(repos);
    if (repos.length > 0 && !selectedRepo) {
      setSelectedRepo(repos[0].id);
      await refreshSyncItems(repos[0].id);
    }
  }, [selectedRepo, refreshSyncItems]);

  const refresh = useCallback(async () => {
    const [d, s] = await Promise.all([api.listDocks(), api.getSettings()]);
    setDocks(d);
    setSettings(s);
    if (s.language) {
      const l = s.language as AppLang;
      setLangState(l);
      safeLocalStorageSet('lang', s.language);
      if (l === 'auto') {
        setResolvedLang(detectSystemLang());
      } else {
        setResolvedLang(l as 'en' | 'zh');
      }
    }
    if (s.theme === 'light' || s.theme === 'dark') {
      setColorModeState(s.theme as ColorMode);
      removeCustomThemeColors();
      setCustomColorsState(null);
    } else if (s.theme === 'custom') {
      const colors: CustomColors = {
        primary: s.custom_primary_color || '#1976d2',
        secondary: s.custom_secondary_color || '#dc004e',
        background: s.custom_background_color || '#ffffff',
      };
      setCustomColorsState(colors);
      setColorModeState(isLightColor(colors.background) ? 'light' : 'dark');
      applyCustomThemeColors(colors);
    }
    setFontSizeState(normalizeFontSize(s.font_size));
    await Promise.all([refreshRepositories(), refreshScheduler()]);
  }, [refreshRepositories, refreshScheduler]);

  const setLang = useCallback((l: AppLang) => {
    setLangState(l);
    safeLocalStorageSet('lang', l);
    if (l === 'auto') {
      setResolvedLang(detectSystemLang());
    } else {
      setResolvedLang(l as 'en' | 'zh');
    }
    api.updateSettings({ language: l }).catch((e) => { logger.warn('config: language update failed:', e); });
  }, []);

  const setUseDockBar = useCallback((value: boolean) => {
    setUseDockBarState(value);
    safeLocalStorageSet('useDockBar', String(value));
  }, []);

  const setDockBarPromptShown = useCallback((value: boolean) => {
    setDockBarPromptShownState(value);
    safeLocalStorageSet('dockBarPromptShown', String(value));
  }, []);

  const handleSetSelectedRepo = useCallback((id: string | null) => {
    setSelectedRepo(id);
    setSelectedSyncItem(null);
    setSyncTasks([]);
    if (id) refreshSyncItems(id);
  }, [refreshSyncItems]);

  const handleSetSelectedSyncItem = useCallback((id: string | null) => {
    setSelectedSyncItem(id);
    if (id) refreshSyncTasks(id);
  }, [refreshSyncTasks]);

  useEffect(() => {
    refresh().catch((e) => console.error('Initial refresh failed:', e));
  }, []);

  const value = useMemo(() => ({
    docks, repositories, syncItems, allSyncItems, allSyncItemsLoading, allSyncItemsError, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem,
    setSelectedRepo: handleSetSelectedRepo,
    setSelectedSyncItem: handleSetSelectedSyncItem,
    refresh, refreshRepositories, refreshSyncItems, refreshAllSyncItems, refreshSyncTasks, refreshScheduler,
    updateSyncItemState,
    lang, setLang, t, resolvedLang,
    colorMode, setColorMode, fontSize, setFontSize, toggleColorMode,
    customColors, setCustomColors, clearCustomColors,
    useDockBar, setUseDockBar, dockBarPromptShown, setDockBarPromptShown,
  }), [
    docks, repositories, syncItems, allSyncItems, allSyncItemsLoading, allSyncItemsError, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem, lang, t, resolvedLang,
    colorMode, fontSize, customColors,
    useDockBar, dockBarPromptShown,
    refresh, refreshRepositories, refreshSyncItems, refreshAllSyncItems, refreshSyncTasks,
    refreshScheduler, updateSyncItemState, setLang,
    handleSetSelectedRepo, handleSetSelectedSyncItem,
    setColorMode, setFontSize, toggleColorMode, setCustomColors, clearCustomColors,
    setUseDockBar, setDockBarPromptShown,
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
