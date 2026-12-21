import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { logger } from '../utils/logger';
import type { DockListItem, RepositoryListItem, SyncItem, SyncItemState, SyncTask, Settings, SchedulerStatus } from '../domain';
import type { Lang, TranslationKey } from '../i18n';
import { getTranslator } from '../i18n';
import type { ColorMode, FontSize } from '../theme/index';
import { isValidColorValue } from '../theme/index';

export type View = 'dashboard' | 'repositories' | 'sync-items' | 'tasks' | 'settings';

export type AppLang = Lang | 'auto';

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
  /**
   * `background: true` refreshes behind the scenes (terminal-state refresh
   * bus): it neither toggles `allSyncItemsLoading` nor replaces an already
   * populated list with an error, so the page in view stays stable.
   */
  refreshAllSyncItems: (options?: { background?: boolean }) => Promise<void>;
  refreshSyncTasks: (itemId: string) => Promise<void>;
  refreshScheduler: () => Promise<void>;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  /**
   * Startup refresh failure as raw error text for the persistent banner
   * (ER-12); null while the startup data loads successfully.
   */
  startupError: string | null;
  /** Re-runs the startup refresh: clears `startupError` on success, updates it on failure. */
  retryStartup: () => Promise<void>;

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
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5;
}

function applyCustomThemeColors(colors: CustomColors) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (isValidColorValue(colors.primary)) root.style.setProperty('--custom-primary', colors.primary);
  if (isValidColorValue(colors.secondary)) root.style.setProperty('--custom-secondary', colors.secondary);
  if (isValidColorValue(colors.background)) root.style.setProperty('--custom-background', colors.background);
}

function removeCustomThemeColors() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.removeProperty('--custom-primary');
  root.style.removeProperty('--custom-secondary');
  root.style.removeProperty('--custom-background');
}

function detectSystemLang(): 'en' | 'zh' {
  if (typeof navigator === 'undefined') return 'en';
  const lang = navigator.language || navigator.languages?.[0] || 'en';
  return lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

/**
 * Maps a raw language value (the server setting or the persisted preference)
 * onto the three values the app knows. A region-qualified value such as
 * `zh-CN` follows its base language; anything else follows the system language.
 */
export function normalizeAppLang(value: string | null | undefined): AppLang {
  const normalized = (value ?? '').trim().toLowerCase();
  if (normalized.startsWith('zh')) return 'zh';
  if (normalized.startsWith('en')) return 'en';
  return 'auto';
}

/** The concrete UI language behind an app language: `auto` follows the system language. */
export function resolveAppLang(lang: AppLang): Lang {
  return lang === 'auto' ? detectSystemLang() : lang;
}

/** Raw error text for the startup banner; the localized prefix comes from the banner itself. */
function describeStartupFailure(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

const STORAGE_PREFIX = 'repoharbor:';

function safeLocalStorageGet(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.getItem === 'function') {
      const prefixed = STORAGE_PREFIX + key;
      const val = window.localStorage.getItem(prefixed);
      if (val !== null) return val;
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
      window.localStorage.setItem(STORAGE_PREFIX + key, value);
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
  const selectedRepoRef = useRef<string | null>(null);
  selectedRepoRef.current = selectedRepo;
  const hasInitiallySelectedRepo = useRef(false);
  const [selectedSyncItem, setSelectedSyncItem] = useState<string | null>(null);
  // The dock bar is not persistent by default: safeLocalStorageGet
  // returns null only when the key was never written, so null keeps the
  // bar drag-only; an explicit legacy 'true'/'false' is honored as the
  // user's saved choice.
  const [useDockBar, setUseDockBarState] = useState(() => {
    const saved = safeLocalStorageGet('useDockBar');
    return saved === null ? false : saved === 'true';
  });
  const [dockBarPromptShown, setDockBarPromptShownState] = useState(() => safeLocalStorageGet('dockBarPromptShown') === 'true');

  const [lang, setLangState] = useState<AppLang>(() => normalizeAppLang(safeLocalStorageGet('lang')));

  const [resolvedLang, setResolvedLang] = useState<'en' | 'zh'>(() => resolveAppLang(normalizeAppLang(safeLocalStorageGet('lang'))));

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
    safeLocalStorageSet('theme', mode);
  }, []);

  const setFontSize = useCallback((size: FontSize) => {
    setFontSizeState(size);
    safeLocalStorageSet('font_size', size);
    api.updateSettings({ font_size: size }).catch(e => logger.error('config: failed to update font size:', e));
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
      safeLocalStorageSet('theme', next);
      api.updateSettings({ theme: next }).catch(e => logger.error('config: failed to update theme:', e));
      removeCustomThemeColors();
      setCustomColorsState(null);
      return next;
    });
  }, []);

  const refreshAllSyncItems = useCallback(async (options?: { background?: boolean }) => {
    const background = options?.background === true;
    // A background refresh (terminal-state refresh bus) must not flip the
    // loading flag: views swap the populated list for a spinner while it is
    // set, which made the sync-items page flicker and lose its scroll
    // position after every settled sync.
    if (!background) {
      setAllSyncItemsLoading(true);
      setAllSyncItemsError(null);
    }
    try {
      const items = await api.listSyncItems();
      setAllSyncItems(items);
      setAllSyncItemsError(null);
    } catch (e) {
      if (background) {
        // Keep the data the user is looking at; a settled sync elsewhere
        // must not blank the page because its refresh happened to fail.
        logger.warn('config: background refresh of sync items failed:', e);
      } else {
        setAllSyncItemsError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (!background) setAllSyncItemsLoading(false);
    }
  }, []);

  const refreshSyncTasks = useCallback(async (itemId: string) => {
    try {
      const tasks = await api.listSyncTasks(itemId);
      setSyncTasks(tasks);
    } catch (e) {
      logger.error('config: failed to refresh sync tasks:', e);
    }
  }, []);

  const refreshScheduler = useCallback(async () => {
    try {
      const status = await api.getSchedulerStatus();
      setSchedulerStatus(status);
    } catch (e) {
      logger.warn('config: failed to refresh scheduler:', e);
      setSchedulerStatus(null);
    }
  }, []);

  const updateSyncItemState = useCallback((itemId: string, currentState: SyncItemState) => {
    setSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
    setAllSyncItems(prev => prev.map(si => si.id === itemId ? { ...si, current_state: currentState } : si));
  }, []);

  const refreshSyncItems = useCallback(async (repoId?: string) => {
    const rId = repoId || selectedRepo || undefined;
    if (!rId) { setSyncItems([]); return; }
    try {
      const items = await api.listSyncItems({ repo_id: rId });
      setSyncItems(items);
    } catch (e) {
      logger.error('config: failed to refresh sync items:', e);
      setSyncItems([]);
    }
  }, [selectedRepo]);

  const refreshRepositories = useCallback(async () => {
    try {
      const repos = await api.listRepositories();
      setRepositories(repos);
      if (repos.length > 0 && !selectedRepoRef.current && !hasInitiallySelectedRepo.current) {
        hasInitiallySelectedRepo.current = true;
      }
    } catch (e) {
      logger.error('config: failed to refresh repositories:', e);
      setRepositories([]);
    }
  }, []);

  /**
   * The full refresh, reporting whether the startup-critical fetches
   * (docks/settings) failed: `Promise.allSettled` and the child refreshes
   * swallow their errors into logs, so the failure reason is returned to
   * the caller instead.
   */
  const refreshCore = useCallback(async (): Promise<unknown | null> => {
    const [docksResult, settingsResult] = await Promise.allSettled([api.listDocks(), api.getSettings()]);
    if (docksResult.status === 'fulfilled') {
      setDocks(docksResult.value);
    } else {
      logger.error('config: failed to refresh docks:', docksResult.reason);
    }
    if (settingsResult.status === 'fulfilled') {
      const s = settingsResult.value;
      setSettings(s);
      if (s.language) {
        const l = normalizeAppLang(s.language);
        setLangState(l);
        safeLocalStorageSet('lang', l);
        setResolvedLang(resolveAppLang(l));
      }
      if (s.theme === 'light' || s.theme === 'dark') {
        setColorModeState(s.theme as ColorMode);
        removeCustomThemeColors();
        setCustomColorsState(null);
      } else if (s.theme === 'custom') {
        const colors: CustomColors = {
          primary: s.custom_primary_color || '#5e6ad2',
          secondary: s.custom_secondary_color || '#dc004e',
          background: s.custom_background_color || '#ffffff',
        };
        setCustomColorsState(colors);
        setColorModeState(isLightColor(colors.background) ? 'light' : 'dark');
        applyCustomThemeColors(colors);
      }
      setFontSizeState(normalizeFontSize(s.font_size));
    } else {
      logger.error('config: failed to refresh settings:', settingsResult.reason);
    }
    await Promise.allSettled([refreshRepositories(), refreshScheduler()]);
    const failed = [docksResult, settingsResult].find(r => r.status === 'rejected') as PromiseRejectedResult | undefined;
    return failed ? failed.reason : null;
  }, [refreshRepositories, refreshScheduler]);

  const refresh = useCallback(async () => {
    await refreshCore();
  }, [refreshCore]);

  const setLang = useCallback((l: AppLang) => {
    setLangState(l);
    safeLocalStorageSet('lang', l);
    setResolvedLang(resolveAppLang(l));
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

  const [startupError, setStartupError] = useState<string | null>(null);

  const runStartupRefresh = useCallback(async (): Promise<void> => {
    const reason = await refreshCore();
    setStartupError(reason === null ? null : describeStartupFailure(reason));
  }, [refreshCore]);

  const runStartupRefreshRef = useRef(runStartupRefresh);
  runStartupRefreshRef.current = runStartupRefresh;

  useEffect(() => {
    // Startup failures previously fired a transient toast (ER-12); the
    // persistent banner reads `startupError` and retries through this
    // same load exposed as `retryStartup`.
    runStartupRefreshRef.current().catch(e => {
      logger.error('config: startup refresh failed:', e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(() => ({
    docks, repositories, syncItems, allSyncItems, allSyncItemsLoading, allSyncItemsError, syncTasks, settings, schedulerStatus,
    selectedRepo, selectedSyncItem,
    setSelectedRepo: handleSetSelectedRepo,
    setSelectedSyncItem: handleSetSelectedSyncItem,
    refresh, refreshRepositories, refreshSyncItems, refreshAllSyncItems, refreshSyncTasks, refreshScheduler,
    updateSyncItemState,
    startupError, retryStartup: runStartupRefresh,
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
    startupError, runStartupRefresh,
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
