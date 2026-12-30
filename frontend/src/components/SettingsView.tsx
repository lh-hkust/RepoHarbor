import { useState, useEffect, useMemo, useRef, useCallback, useContext } from 'react';
import { useParams, Navigate, useNavigate, Link as RouterLink } from 'react-router-dom';
import { Box, Typography, Select, MenuItem, TextField, Button, Switch, Tabs, Tab, Dialog, DialogContent, DialogTitle, DialogActions, Alert, AlertTitle, Link as MuiLink, CircularProgress, Card, CardContent, Divider, useMediaQuery, LinearProgress, Checkbox, Skeleton, ListItemButton, Fade, AppBar, Toolbar, Collapse, Stepper, Step, StepLabel, Chip, Snackbar, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Paper } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { ReactNode, ReactElement } from 'react';
import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlined from '@mui/icons-material/ErrorOutlined';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import SaveOutlined from '@mui/icons-material/SaveOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import RestartAltOutlined from '@mui/icons-material/RestartAltOutlined';
import VisibilityOutlined from '@mui/icons-material/VisibilityOutlined';
import DeleteSweepOutlined from '@mui/icons-material/DeleteSweepOutlined';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import type { FontSize } from '../theme/index';
import { api, ApiRequestError } from '../api';
import type { Settings, LogCleanupFilter, PlatformQuota, Platform } from '../domain';
import { FolderPickerModal } from './FolderPickerModal';
import { PlatformAccountsSection } from './PlatformAccountsSection';
import { ErrorBoundary } from './ErrorBoundary';
import { PageHeader } from './shared/PageHeader';
import { FormField } from './shared/FormField';
import { EmptyState } from './shared/EmptyState';
import { PageContainer } from './shared/PageContainer';
import { ButtonBar } from './shared/ButtonBar';
import { FilterSelect } from './shared/FilterSelect';
import { FREQUENCY_OPTIONS, MANUAL_FREQUENCY_VALUE, CUSTOM_FREQUENCY_VALUE } from '../shared/frequencyPresets';
import { detectPathOverlaps } from '../utils/pathOverlap';
import { logger } from '../utils/logger';
import { toastError } from '../utils/errorMapping';
import { getAccountErrorMessageKey, getAccountErrorRetrySeconds } from '../utils/accountErrors';
import { useSseReconnect } from '../hooks/useSseReconnect';
import { GuidedTourContext, useGuidedTours } from '../tours/GuidedTourProvider';
import { resetTours } from '../tours/tourStorage';
import { LanOwnerPanel } from '../lan/LanOwnerPanel';
import { isLoopbackOrigin } from '../lan/lanSession';

type TabName = 'general' | 'sync' | 'docks' | 'advanced';

// Factory reset reports through the operation events (routes/settings.rs,
// `factory_reset`), never through the sync events. Module level on purpose:
// useSseReconnect keys its subscription on the array identity, so an inline
// literal would tear down and reopen the event stream on every render.
const FACTORY_RESET_SSE_EVENT_TYPES = ['operation_progress', 'operation_completed'];

function TabPanel({ children, value, index }: { children: ReactNode; value: string; index: string }) {
  const hidden = value !== index;
  return (
    <div role="tabpanel" hidden={hidden} id={`tabpanel-${index}`} aria-labelledby={`tab-${index}`}>
      {!hidden && <Fade in={true} timeout={250} mountOnEnter unmountOnExit>{children as ReactElement}</Fade>}
    </div>
  );
}

/**
 * Help & guidance section of the general settings tab (Wave C onboarding):
 * the switch that turns automatic guided tours on or off, and the button
 * that replays the baseline tour from its first step. `resetTours` forgets
 * every seen tour first, so the replayed tour also becomes due again on
 * its own route.
 */
function ToursSettingsSection() {
  const { t } = useConfig();
  const { toursEnabled, setToursEnabled, startTour } = useGuidedTours();

  const handleReplayBaselineTour = () => {
    resetTours();
    startTour('tour-baseline');
  };

  return (
    <>
      <Divider sx={{ my: 2 }} />
      <Box id="setting-tours">
        <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('settingsToursSectionTitle')}</Typography>
        <FormField label={t('settingsToursAutoShowLabel')} helpText={t('settingsToursAutoShowHint')}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Switch
              checked={toursEnabled}
              onChange={(_, checked) => setToursEnabled(checked)}
              size="small"
            />
          </Box>
        </FormField>
        <FormField label={t('settingsToursReplayLabel')}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Button variant="outlined" size="small" onClick={handleReplayBaselineTour}>
              {t('settingsToursReplayButton')}
            </Button>
          </Box>
        </FormField>
      </Box>
    </>
  );
}

function isLightColor(hex: string): boolean {
  if (!isValidHex(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5;
}

function isValidHex(hex: string): boolean {
  return /^#[0-9A-Fa-f]{6}$/.test(hex);
}

function safeNumber(value: string | number, fallback: number): number {
  if (typeof value === 'string' && value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

const MAX_IMPORT_FILE_SIZE = 10 * 1024 * 1024;

const SETTING_SYNONYMS: Record<string, string[]> = {
  'scheduler_interval': ['interval', '间隔', '调度', 'scheduler'],
  'cache_ttl_days': ['cache', '缓存', 'ttl'],
  'max_concurrent_syncs': ['concurrent', '并发', 'sync'],
  'disk_space_threshold': ['disk', '磁盘', '空间', 'space'],
  'pause_timeout_hours': ['pause', '暂停', 'timeout', '超时'],
  'sync_timeout_minutes': ['sync timeout', '同步超时'],
  'max_retry_attempts': ['retry', '重试', 'attempts'],
  'default_proxy': ['proxy', '代理'],
  'git_path': ['git', 'git路径'],
  'listen_port': ['port', '端口'],
  'db_path': ['database', '数据库', '路径', 'path'],
  'theme': ['theme', '主题', '外观'],
  'language': ['language', '语言'],
  'font_size': ['font', '字体', '大小'],
  'llm_api_key': ['api key', '密钥', 'llm'],
  'llm_endpoint': ['endpoint', '端点', 'llm'],
  'llm_model': ['model', '模型', 'llm'],
  'llm_api_format': ['format', '格式', 'llm'],
  'auto_start': ['auto start', '自启动', '开机'],
  'log_retention_days': ['log retention', '日志保留'],
  'log_retention_count': ['log count', '日志数量'],
};

export function SettingsView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, refresh, docks, setLang, schedulerStatus, refreshScheduler, useDockBar, setUseDockBar } = useConfig();
  const { fontSize, setFontSize, setColorMode: setCtxColorMode, setCustomColors: setCtxCustomColors, clearCustomColors: clearCtxCustomColors } = useColorMode();
  // Read directly instead of through `useGuidedTours()` to detect the missing
  // provider: the tours section is simply omitted when the view is rendered
  // outside it (the application always mounts the provider).
  const guidedTours = useContext(GuidedTourContext);
  const theme = useTheme();
  const isWide = useMediaQuery(theme.breakpoints.up('md'));
  const navigate = useNavigate();
  const { tab } = useParams<{ tab: string }>();
  const validTabs: TabName[] = ['general', 'docks', 'sync', 'advanced'];
  const oldTabMap: Record<string, TabName> = { program: 'sync', appearance: 'general', logs: 'advanced' };
  const currentTab: TabName = validTabs.includes(tab as TabName) ? (tab as TabName) : (oldTabMap[tab || ''] || 'general');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsError, setSettingsError] = useState(false);
  const [retryAction, setRetryAction] = useState<(() => Promise<void>) | null>(null);
  const [loadingMinTime, setLoadingMinTime] = useState(true);
  const [savingSync, setSavingSync] = useState(false);
  const [savingPort, setSavingPort] = useState(false);
  const [savingDataPath, setSavingDataPath] = useState(false);
  const [savingLLM, setSavingLLM] = useState(false);
  const [savingPerformance, setSavingPerformance] = useState(false);
  const [savingLog, setSavingLog] = useState(false);
  const [restartStatus, setRestartStatus] = useState<null | 'counting' | 'polling' | 'success' | 'timeout'>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedSetting, setHighlightedSetting] = useState<string | null>(null);
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);
  const [showDataPathPicker, setShowDataPathPicker] = useState(false);
  const [showCachePathPicker, setShowCachePathPicker] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);

  const [logFilter, setLogFilter] = useState<LogCleanupFilter>({});
  const [logStatusFilter, setLogStatusFilter] = useState<string[]>([]);
  const [logPreviewResult, setLogPreviewResult] = useState<number | null>(null);
  const [logCleaningUp, setLogCleaningUp] = useState(false);

  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [selectedPlatforms, setSelectedPlatforms] = useState<Set<string>>(new Set());
  const [platformQuotas, setPlatformQuotas] = useState<Record<string, PlatformQuota | null>>({});
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [countdowns, setCountdowns] = useState<Record<string, number | null>>({});
  const [tokenInputs, setTokenInputs] = useState<Record<string, string>>({});
  const [tokenStatuses, setTokenStatuses] = useState<Record<string, boolean>>({});
  const [tokenValidating, setTokenValidating] = useState<Record<string, boolean>>({});
  const [tokenValidationMessage, setTokenValidationMessage] = useState<Record<string, string>>({});

  const [importFile, setImportFile] = useState<File | null>(null);
  const [unsavedChanges, setUnsavedChanges] = useState(false);
  const [dirtyTabs, setDirtyTabs] = useState<Set<TabName>>(new Set());
  const savingRef = useRef(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const [schedulerInterval, setSchedulerInterval] = useState<number>(60);
  const [schedulerConfirmOpen, setSchedulerConfirmOpen] = useState(false);
  const [schedulerRunningCount, setSchedulerRunningCount] = useState(0);

  const [customColors, setCustomColors] = useState({ primary: '#5e6ad2', secondary: '#dc004e', background: '#ffffff' });
  const [performanceSettings, setPerformanceSettings] = useState({ maxConcurrentSyncs: 2, syncTimeoutMinutes: 10, maxRetryAttempts: 3, maxConcurrentReleaseSyncs: 5 });
  const [dockDefaults, setDockDefaults] = useState({ namingStrategy: '', proxy: '', syncFrequency: '' });
  const [savingDockDefaults, setSavingDockDefaults] = useState(false);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [gitlabInstances, setGitlabInstances] = useState<string[]>([]);
  const [newGitlabHost, setNewGitlabHost] = useState('');
  const [savingGitlab, setSavingGitlab] = useState(false);
  const [gitStatus, setGitStatus] = useState<{ available: boolean; version: string | null } | null>(null);

  const themeSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isInteractingRef = useRef(false);
  const lastSavedColorsRef = useRef(customColors);
  const pendingColorsRef = useRef(customColors);
  const [themeSaveError, setThemeSaveError] = useState(false);

  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const focusedFieldRef = useRef<{ element: HTMLInputElement | HTMLTextAreaElement; value: string } | null>(null);
  const isDialogOpenRef = useRef(false);
  const saveHandlerRef = useRef<(() => void) | null>(null);
  const savedPortRef = useRef<number | null>(null);
  const savedDbPathRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (restartTimerRef.current) clearInterval(restartTimerRef.current);
      if (themeSaveTimerRef.current) {
        clearTimeout(themeSaveTimerRef.current);
        themeSaveTimerRef.current = null;
        const pending = pendingColorsRef.current;
        const saved = lastSavedColorsRef.current;
        if (pending && (pending.primary !== saved.primary || pending.secondary !== saved.secondary || pending.background !== saved.background)) {
          Promise.resolve(api.updateSettings({
            custom_primary_color: pending.primary,
            custom_secondary_color: pending.secondary,
            custom_background_color: pending.background,
          })).catch(e => {
            logger.error('settings: theme color flush on unmount failed:', e);
          });
        }
      }
      isInteractingRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setLoadingMinTime(false), 300);
    return () => clearTimeout(timer);
  }, []);

  const [importPreview, setImportPreview] = useState<{ diff: Record<string, unknown>; json: string } | null>(null);
  const [importPreviewLoading, setImportPreviewLoading] = useState(false);
  const [factoryResetOpen, setFactoryResetOpen] = useState(false);
  const [factoryResetStep, setFactoryResetStep] = useState(0);
  const [factoryResetInput, setFactoryResetInput] = useState('');
  const [factoryResetLoading, setFactoryResetLoading] = useState(false);
  const [factoryResetProgress, setFactoryResetProgress] = useState<number>(0);
  const [resetDefaultsOpen, setResetDefaultsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const factoryResetCompleteRef = useRef<(() => void) | null>(null);
  // Task id of the factory reset this page started. operation_completed carries
  // no phase, so the completion of that reset is recognised by this id alone.
  const factoryResetTaskIdRef = useRef<string | null>(null);

  const handleFactoryResetSse = useCallback((data: unknown) => {
    // Every event arrives as { id, type, data, timestamp } and the fields the
    // reset reports live inside `data`; a message without that envelope is
    // not a reset event.
    if (typeof data !== 'object' || data === null) return;
    const event = data as { type?: unknown; data?: unknown };
    if (typeof event.type !== 'string' || typeof event.data !== 'object' || event.data === null) return;
    const eventData = event.data as Record<string, unknown>;
    if (
      event.type === 'operation_progress' &&
      eventData.phase === 'factory_reset' &&
      typeof eventData.current === 'number' &&
      typeof eventData.total === 'number'
    ) {
      setFactoryResetProgress(eventData.current);
    }
    if (
      event.type === 'operation_completed' &&
      typeof eventData.task_id === 'string' &&
      eventData.task_id === factoryResetTaskIdRef.current
    ) {
      factoryResetTaskIdRef.current = null;
      if (eventData.success === false) {
        // The server stays up when the reset fails: leave the dialog usable
        // and report why, instead of starting the restart countdown.
        setFactoryResetLoading(false);
        setFactoryResetProgress(0);
        const summary = eventData.summary as Record<string, unknown> | null | undefined;
        onToast(toastError(t, new Error(typeof summary?.error === 'string' ? summary.error : '')));
        return;
      }
      setFactoryResetLoading(false);
      setFactoryResetOpen(false);
      setFactoryResetStep(0);
      setFactoryResetInput('');
      setFactoryResetProgress(0);
      factoryResetCompleteRef.current?.();
      factoryResetCompleteRef.current = null;
    }
  }, [t, onToast]);

  useSseReconnect('/api/events/stream', handleFactoryResetSse, FACTORY_RESET_SSE_EVENT_TYPES);

  const pathOverlaps = useMemo(() => detectPathOverlaps(docks), [docks]);

  const isLinuxServer = typeof window !== 'undefined' &&
    navigator.userAgent.toLowerCase().includes('linux') &&
    !(window as unknown as { __TAURI__?: unknown }).__TAURI__;

  const searchResults = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase();
    const results: { key: string; label: string; tab: TabName; elementId: string }[] = [];
    const settingMap: { key: string; label: string; tab: TabName; elementId: string }[] = [
      { key: 'theme', label: t('theme'), tab: 'general', elementId: 'setting-theme' },
      { key: 'language', label: t('language'), tab: 'general', elementId: 'setting-language' },
      { key: 'font_size', label: t('fontSize'), tab: 'general', elementId: 'setting-font-size' },
      { key: 'auto_start', label: t('autoStart'), tab: 'general', elementId: 'setting-auto-start' },
      { key: 'collection_removal_behavior', label: t('collectionSettingsRemovalBehavior'), tab: 'general', elementId: 'setting-collection-removal' },
      { key: 'collection_panel_visible', label: t('collectionSettingsPanelVisible'), tab: 'general', elementId: 'setting-collection-panel' },
      { key: 'collection_filter_recursive', label: t('collectionSettingsFilterRecursive'), tab: 'general', elementId: 'setting-collection-recursive' },
      { key: 'scheduler_interval', label: t('schedulerInterval'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'cache_ttl_days', label: t('cacheTtl'), tab: 'sync', elementId: 'setting-cache-ttl' },
      { key: 'pause_timeout_hours', label: t('pauseTimeout'), tab: 'sync', elementId: 'setting-pause-timeout' },
      { key: 'mass_deletion_threshold_percent', label: t('massDeletionThreshold'), tab: 'sync', elementId: 'setting-mass-deletion-threshold' },
      { key: 'git_path', label: t('gitPath'), tab: 'sync', elementId: 'setting-git-path' },
      { key: 'default_proxy', label: t('defaultProxy'), tab: 'sync', elementId: 'setting-default-proxy' },
      { key: 'disk_space_threshold', label: t('diskSpaceThreshold'), tab: 'sync', elementId: 'setting-disk-space-threshold' },
      { key: 'max_concurrent_syncs', label: t('settingsMaxConcurrentSyncs'), tab: 'sync', elementId: 'setting-max-concurrent-syncs' },
      { key: 'sync_timeout_minutes', label: t('settingsSyncTimeoutMinutes'), tab: 'sync', elementId: 'setting-sync-timeout-minutes' },
      { key: 'max_retry_attempts', label: t('settingsMaxRetryAttempts'), tab: 'sync', elementId: 'setting-max-retry-attempts' },
      { key: 'max_concurrent_release_syncs', label: t('settingsMaxConcurrentReleaseSyncs'), tab: 'sync', elementId: 'setting-max-concurrent-release-syncs' },
      { key: 'listen_port', label: t('listenPort'), tab: 'advanced', elementId: 'setting-listen-port' },
      { key: 'db_path', label: t('dataPath'), tab: 'advanced', elementId: 'setting-db-path' },
      { key: 'llm_api_format', label: t('llmApiFormat'), tab: 'advanced', elementId: 'setting-llm-api-format' },
      { key: 'llm_endpoint', label: t('llmEndpoint'), tab: 'advanced', elementId: 'setting-llm-endpoint' },
      { key: 'llm_model', label: t('llmModel'), tab: 'advanced', elementId: 'setting-llm-model' },
      { key: 'llm_api_key', label: t('llmApiKey'), tab: 'advanced', elementId: 'setting-llm-api-key' },
      { key: 'log_retention_days', label: t('settingsMaxLogAge'), tab: 'advanced', elementId: 'setting-log-retention-days' },
      { key: 'log_retention_count', label: t('settingsMaxTaskRecords'), tab: 'advanced', elementId: 'setting-log-retention-count' },
    ];
    for (const s of settingMap) {
      if (s.key.toLowerCase().includes(q) || s.label.toLowerCase().includes(q)) {
        results.push(s);
        continue;
      }
      const synonyms = SETTING_SYNONYMS[s.key];
      if (synonyms && synonyms.some(syn => syn.toLowerCase().includes(q))) {
        results.push(s);
      }
    }
    return results;
  }, [searchQuery, t]);

  const searchScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleSearchClick = (tab: TabName, elementId: string) => {
    navigate(`/settings/${tab}`);
    setSearchQuery('');
    if (searchScrollTimerRef.current) clearTimeout(searchScrollTimerRef.current);
    searchScrollTimerRef.current = setTimeout(() => {
      const el = document.getElementById(elementId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setHighlightedSetting(elementId);
        setTimeout(() => setHighlightedSetting(null), 3000);
      }
    }, 100);
  };

  useEffect(() => {
    return () => {
      if (searchScrollTimerRef.current) clearTimeout(searchScrollTimerRef.current);
    };
  }, []);

  const applySettings = (s: Settings) => {
    setSettings(s);
    savedPortRef.current = s.listen_port ?? 8427;
    savedDbPathRef.current = s.db_path ?? null;
    if (s.custom_primary_color || s.custom_secondary_color || s.custom_background_color) {
      const loaded = {
        primary: s.custom_primary_color || '#5e6ad2',
        secondary: s.custom_secondary_color || '#dc004e',
        background: s.custom_background_color || '#ffffff',
      };
      setCustomColors(loaded);
      lastSavedColorsRef.current = loaded;
    }
    if (s.max_concurrent_syncs || s.sync_timeout_minutes || s.max_retry_attempts || s.max_concurrent_release_syncs) {
      setPerformanceSettings({
        maxConcurrentSyncs: s.max_concurrent_syncs ?? 2,
        syncTimeoutMinutes: s.sync_timeout_minutes ?? 10,
        maxRetryAttempts: s.max_retry_attempts ?? 3,
        maxConcurrentReleaseSyncs: s.max_concurrent_release_syncs ?? 5,
      });
    }
    setDockDefaults({
      namingStrategy: s.default_dock_naming_strategy || '',
      proxy: s.default_dock_proxy || '',
      syncFrequency: s.default_dock_sync_frequency || '',
    });
    setGitlabInstances(s.gitlab_instances || []);
  };

  const markDirty = useCallback((tabName: TabName) => {
    setDirtyTabs(prev => {
      const next = new Set(prev);
      next.add(tabName);
      return next;
    });
    setUnsavedChanges(true);
  }, []);

  const clearDirty = useCallback((tabName: TabName) => {
    setDirtyTabs(prev => {
      const next = new Set(prev);
      next.delete(tabName);
      return next;
    });
  }, []);

  useEffect(() => {
    setUnsavedChanges(dirtyTabs.size > 0);
  }, [dirtyTabs]);

  useEffect(() => {
    api.getSettings().then(s => {
      applySettings(s);
      setSettingsError(false);
    }).catch((e) => {
      logger.error('settings: failed to load settings:', e);
      setSettingsError(true);
      setRetryAction(() => async () => {
        const s = await api.getSettings();
        applySettings(s);
        setSettingsError(false);
        setRetryAction(null);
      });
    });
  }, []);

  useEffect(() => {
    if (schedulerStatus?.check_interval_secs) {
      setSchedulerInterval(schedulerStatus.check_interval_secs);
    }
  }, [schedulerStatus]);

  const platformDisplayName = (p: string) => {
    const map: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab' };
    return map[p] || p.charAt(0).toUpperCase() + p.slice(1);
  };

  const fetchPlatformsAndQuotas = useCallback(async () => {
    setQuotaLoading(true);
    try {
      const ps = await api.getPlatforms();
      setPlatforms(ps);
      const quotas: Record<string, PlatformQuota | null> = {};
      for (const p of ps) {
        try {
          quotas[p.platform] = await api.getPlatformQuota(p.platform);
        } catch (e) {
          logger.error('settings: failed to fetch platform quota:', e);
          quotas[p.platform] = null;
        }
      }
      setPlatformQuotas(quotas);
      const statuses: Record<string, boolean> = {};
      for (const p of ps) {
        try {
          const res = await api.getPlatformToken(p.platform);
          statuses[p.platform] = res.configured;
        } catch (e) {
          logger.error('settings: failed to fetch platform token status:', e);
          statuses[p.platform] = false;
        }
      }
      setTokenStatuses(statuses);
    } catch (e) {
      logger.error('settings: failed to fetch platforms and quotas:', e);
      setPlatforms([]);
    }
    setQuotaLoading(false);
  }, []);

  useEffect(() => {
    fetchPlatformsAndQuotas();
    const interval = setInterval(fetchPlatformsAndQuotas, 60_000);
    return () => clearInterval(interval);
  }, [fetchPlatformsAndQuotas]);

  useEffect(() => {
    const newCountdowns: Record<string, number | null> = {};
    for (const p of platforms) {
      const q = platformQuotas[p.platform];
      newCountdowns[p.platform] = q?.reset_in_secs ?? null;
    }
    setCountdowns(newCountdowns);
    const timer = setInterval(() => {
      setCountdowns(prev => {
        const updated: Record<string, number | null> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v == null) { updated[k] = null; continue; }
          if (v <= 1) { updated[k] = 0; continue; }
          updated[k] = v - 1;
        }
        return updated;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [platformQuotas, platforms]);

  useEffect(() => {
    if (!unsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [unsavedChanges]);

  const pollForRestart = (url: string) => {
    let attempts = 0;
    setRestartStatus('polling');
    pollIntervalRef.current = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        if (pollIntervalRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
        }
        setRestartCountdown(null);
        setRestartStatus('timeout');
        onToast({ message: t('restartTimeout'), type: 'error' });
        return;
      }
      try {
        const res = await fetch(`${url}/api/settings`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        if (pollIntervalRef.current) {
          clearInterval(pollIntervalRef.current);
          pollIntervalRef.current = null;
        }
        setRestartCountdown(null);
        setRestartStatus('success');
        onToast({ message: t('restartSuccess'), type: 'success' });
        setTimeout(() => { window.location.href = url; }, 500);
      } catch (e) {
        logger.warn('settings: restart poll attempt failed:', e);
      }
    }, 1000);
  };

  const startRestartFlow = async (newPort?: number) => {
    setRestartStatus('counting');
    setRestartCountdown(5);
    restartTimerRef.current = setInterval(() => {
      setRestartCountdown(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          if (restartTimerRef.current) {
            clearInterval(restartTimerRef.current);
            restartTimerRef.current = null;
          }
          api.restartServer().then(() => {
            const url = newPort && isLoopbackOrigin() ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          }).catch((e: unknown) => {
            logger.warn('settings: restart request failed, polling for reconnect:', e);
            const url = newPort && isLoopbackOrigin() ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handlePortSaveAndRestart = async () => {
    if (!settings) return;
    const newPort = settings.listen_port || 8427;
    if (newPort < 1 || newPort > 65535) {
      onToast({ message: t('invalidPortRange'), type: 'error' });
      return;
    }
    setSavingPort(true);
    try {
      await api.updateSettings({ listen_port: newPort });
      savedPortRef.current = newPort;
      await startRestartFlow(newPort);
    } catch (e) {
      onToast(toastError(t, e));
    }
    setSavingPort(false);
  };

  const handleAutoStartToggle = async () => {
    if (!settings) return;
    const newValue = !settings.auto_start;
    setSettings({ ...settings, auto_start: newValue });
    try {
      await api.updateSettings({ auto_start: newValue });
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast(toastError(t, e));
      setSettings({ ...settings, auto_start: !newValue });
    }
  };

  const handleDataPathSaveAndRestart = async () => {
    if (!settings) return;
    setSavingDataPath(true);
    try {
      await api.updateSettings({ db_path: settings.db_path });
      savedDbPathRef.current = settings.db_path;
      await startRestartFlow();
    } catch (e) {
      onToast(toastError(t, e));
    }
    setSavingDataPath(false);
  };

  const handleInstantSave = async (key: keyof Settings, value: string | number | boolean | null) => {
    if (!settings) return;
    const oldValue = settings[key];
    const updated = { ...settings, [key]: value };
    setSettings(updated);
    if (key === 'theme') {
      if (value === 'custom') {
        setCtxColorMode(isLightColor(customColors.background) ? 'light' : 'dark');
        setCtxCustomColors(customColors);
      } else {
        clearCtxCustomColors();
        setCtxColorMode((value || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) as 'light' | 'dark');
      }
    }
    if (key === 'language') {
      setLang(value as 'en' | 'zh');
    }
    if (key === 'font_size') {
      setFontSize(value as FontSize);
    }
    try {
      await api.updateSettings({ [key]: value } as Partial<Settings>);
      // The fleet settings are read live off the context settings by other
      // views (the repositories-page panel, the fleet center, the filter
      // hook), so an accepted save also refreshes the context copy — the
      // new value applies without a page reload (CT6, C6-A5/C6-A6).
      if (key === 'collection_removal_behavior'
        || key === 'collection_panel_visible'
        || key === 'collection_filter_recursive') {
        await refresh();
      }
    } catch (e) {
      logger.error('settings: instant save failed:', e);
      setSettings({ ...settings, [key]: oldValue });
      if (key === 'theme') {
        if (oldValue === 'custom') {
          setCtxColorMode(isLightColor(customColors.background) ? 'light' : 'dark');
          setCtxCustomColors(customColors);
        } else {
          clearCtxCustomColors();
          setCtxColorMode((oldValue || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) as 'light' | 'dark');
        }
      }
      if (key === 'language') {
        setLang(oldValue as 'en' | 'zh');
      }
      if (key === 'font_size') {
        setFontSize(oldValue as FontSize);
      }
      onToast({ message: t('instantSaveFailed'), type: 'error' });
    }
  };

  const handleProgramSave = async (): Promise<boolean> => {
    if (!settings) return false;
    if (schedulerInterval < 10) {
      onToast({ message: t('syncIntervalWarning'), type: 'warning' });
      return false;
    }
    setSavingSync(true);
    try {
      await api.updateSettings({
        default_proxy: settings.default_proxy,
        cache_ttl_days: settings.cache_ttl_days,
        pause_timeout_hours: settings.pause_timeout_hours,
        mass_deletion_threshold_percent: settings.mass_deletion_threshold_percent,
        git_path: settings.git_path,
        scheduled_checksum_action: settings.scheduled_checksum_action,
        disk_space_threshold_gb: settings.disk_space_threshold_gb,
        scheduler_interval_secs: schedulerInterval,
        default_sync_frequency: settings.default_sync_frequency ?? null,
      });
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    } finally {
      setSavingSync(false);
    }
  };

  const buildLogFilter = (): LogCleanupFilter => ({
    ...logFilter,
    status: logStatusFilter.length > 0 ? logStatusFilter : undefined,
  });

  const handlePreviewCleanup = async () => {
    setLogCleaningUp(true);
    try {
      const res = await api.cleanupLogs({ ...buildLogFilter(), dry_run: true });
      setLogPreviewResult(res.would_delete ?? 0);
    } catch (e) {
      onToast(toastError(t, e));
    }
    setLogCleaningUp(false);
  };

  const handleConfirmCleanup = async () => {
    setLogCleaningUp(true);
    try {
      const res = await api.cleanupLogs(buildLogFilter());
      onToast({ message: t('logCleanedUp').replace('{count}', String(res.deleted ?? 0)), type: 'success' });
      setLogPreviewResult(null);
      await refresh();
    } catch (e) {
      onToast(toastError(t, e));
    }
    setLogCleaningUp(false);
  };

  const handleLogSettingsSave = async (): Promise<boolean> => {
    if (!settings) return false;
    setSavingLog(true);
    try {
      await api.updateSettings({
        log_auto_cleanup_interval: settings.log_auto_cleanup_interval,
        log_retention_days: settings.log_retention_days,
        log_retention_count: settings.log_retention_count,
      });
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    } finally {
      setSavingLog(false);
    }
  };

  const handleAdvancedSave = async (): Promise<boolean> => {
    if (!settings) return false;
    setSavingLLM(true);
    try {
      await api.updateSettings({
        llm_api_format: settings.llm_api_format,
        llm_endpoint: settings.llm_endpoint,
        llm_model: settings.llm_model,
        llm_api_key: settings.llm_api_key,
        log_level: settings.log_level,
        log_file_path: settings.log_file_path,
        log_rotation_size_mb: settings.log_rotation_size_mb,
        log_rotation_count: settings.log_rotation_count,
        webhook_url: settings.webhook_url,
        webhook_payload_template: settings.webhook_payload_template,
        cache_dir_path: settings.cache_dir_path,
        cache_cleanup_interval: settings.cache_cleanup_interval,
      } as Partial<Settings>);
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    } finally {
      setSavingLLM(false);
    }
  };

  const handleThemeColorChange = (key: 'primary' | 'secondary' | 'background', value: string) => {
    const newColors = { ...customColors, [key]: value };
    setCustomColors(newColors);
    setCtxCustomColors(newColors);
    pendingColorsRef.current = newColors;
    isInteractingRef.current = true;
    if (themeSaveTimerRef.current) clearTimeout(themeSaveTimerRef.current);
    themeSaveTimerRef.current = setTimeout(async () => {
      themeSaveTimerRef.current = null;
      try {
        await api.updateSettings({
          custom_primary_color: newColors.primary,
          custom_secondary_color: newColors.secondary,
          custom_background_color: newColors.background,
        });
        lastSavedColorsRef.current = newColors;
        if (settings) {
          setSettings({
            ...settings,
            custom_primary_color: newColors.primary,
            custom_secondary_color: newColors.secondary,
            custom_background_color: newColors.background,
          });
        }
      } catch (e) {
        logger.error('settings: theme color save failed:', e);
        if (isInteractingRef.current) {
          setThemeSaveError(true);
        } else {
          const saved = lastSavedColorsRef.current;
          setCustomColors(saved);
          setCtxCustomColors(saved);
          setThemeSaveError(true);
        }
      }
    }, 300);
  };

  const handleThemeColorBlur = () => {
    isInteractingRef.current = false;
  };

  const retryThemeSave = async () => {
    setThemeSaveError(false);
    try {
      await api.updateSettings({
        custom_primary_color: customColors.primary,
        custom_secondary_color: customColors.secondary,
        custom_background_color: customColors.background,
      });
      lastSavedColorsRef.current = customColors;
      if (settings) {
        setSettings({
          ...settings,
          custom_primary_color: customColors.primary,
          custom_secondary_color: customColors.secondary,
          custom_background_color: customColors.background,
        });
      }
    } catch (e) {
      logger.error('settings: theme color retry save failed:', e);
      setThemeSaveError(true);
    }
  };

  const handleThemeColorSave = async (): Promise<boolean> => {
    if (!settings) return false;
    try {
      await api.updateSettings({
        custom_primary_color: customColors.primary,
        custom_secondary_color: customColors.secondary,
        custom_background_color: customColors.background,
      });
      setCtxCustomColors(customColors);
      lastSavedColorsRef.current = customColors;
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    }
  };

  const handleThemeColorReset = async () => {
    const defaults = { primary: '#5e6ad2', secondary: '#dc004e', background: '#ffffff' };
    setCustomColors(defaults);
    setCtxCustomColors(defaults);
    isInteractingRef.current = false;
    if (themeSaveTimerRef.current) { clearTimeout(themeSaveTimerRef.current); themeSaveTimerRef.current = null; }
    try {
      await api.updateSettings({
        custom_primary_color: defaults.primary,
        custom_secondary_color: defaults.secondary,
        custom_background_color: defaults.background,
      });
      lastSavedColorsRef.current = defaults;
      if (settings) {
        setSettings({
          ...settings,
          custom_primary_color: defaults.primary,
          custom_secondary_color: defaults.secondary,
          custom_background_color: defaults.background,
        });
      }
    } catch (e) {
      logger.error('settings: theme color reset failed:', e);
      setThemeSaveError(true);
    }
  };

  const handleRunCleanupNow = async () => {
    setCleanupLoading(true);
    try {
      const res = await api.cleanupLogs();
      onToast({ message: t('logCleanedUp').replace('{count}', String(res.deleted ?? 0)), type: 'success' });
    } catch (e) {
      onToast(toastError(t, e));
    }
    setCleanupLoading(false);
  };

  const handlePerformanceSave = async (): Promise<boolean> => {
    setSavingPerformance(true);
    try {
      await api.updateSettings({
        max_concurrent_syncs: performanceSettings.maxConcurrentSyncs,
        sync_timeout_minutes: performanceSettings.syncTimeoutMinutes,
        max_retry_attempts: performanceSettings.maxRetryAttempts,
        max_concurrent_release_syncs: performanceSettings.maxConcurrentReleaseSyncs,
      });
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    } finally {
      setSavingPerformance(false);
    }
  };

  const handleDockDefaultsSave = async (): Promise<boolean> => {
    setSavingDockDefaults(true);
    try {
      await api.updateSettings({
        default_dock_naming_strategy: dockDefaults.namingStrategy || null,
        default_dock_proxy: dockDefaults.proxy || null,
        default_dock_sync_frequency: dockDefaults.syncFrequency || null,
      });
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      return true;
    } catch (e) {
      onToast(toastError(t, e));
      return false;
    } finally {
      setSavingDockDefaults(false);
    }
  };

  const handleAddGitlabInstance = async () => {
    const host = newGitlabHost.trim().toLowerCase();
    if (!host) return;
    if (gitlabInstances.includes(host)) {
      onToast({ message: t('gitlabHostAlreadyExists'), type: 'warning' });
      return;
    }
    setSavingGitlab(true);
    try {
      const updated = [...gitlabInstances, host];
      await api.updateSettings({ gitlab_instances: updated } as Record<string, unknown>);
      setGitlabInstances(updated);
      setNewGitlabHost('');
      onToast({ message: t('gitlabHostAdded'), type: 'success' });
    } catch (e) {
      onToast(toastError(t, e, 'gitlabHostAddFailed'));
    }
    setSavingGitlab(false);
  };

  const handleRemoveGitlabInstance = async (host: string) => {
    setSavingGitlab(true);
    try {
      const updated = gitlabInstances.filter(h => h !== host);
      await api.updateSettings({ gitlab_instances: updated } as Record<string, unknown>);
      setGitlabInstances(updated);
      onToast({ message: t('gitlabHostRemoved'), type: 'success' });
    } catch (e) {
      onToast(toastError(t, e));
    }
    setSavingGitlab(false);
  };

  const handleSaveAll = async (): Promise<boolean> => {
    if (savingRef.current) return false;
    savingRef.current = true;
    if (dirtyTabs.has('sync')) { setSavingSync(true); setSavingPerformance(true); }
    if (dirtyTabs.has('docks')) { setSavingDockDefaults(true); }
    if (dirtyTabs.has('advanced')) { setSavingLLM(true); setSavingLog(true); }

    try {
      const promises: Promise<boolean>[] = [];
      const promiseTabs: TabName[] = [];

      if (dirtyTabs.has('sync')) {
        promises.push(handleProgramSave()); promiseTabs.push('sync');
        promises.push(handlePerformanceSave()); promiseTabs.push('sync');
      }
      if (dirtyTabs.has('docks')) {
        promises.push(handleDockDefaultsSave()); promiseTabs.push('docks');
      }
      if (dirtyTabs.has('advanced')) {
        promises.push(handleAdvancedSave()); promiseTabs.push('advanced');
        promises.push(handleLogSettingsSave()); promiseTabs.push('advanced');
      }
      if (dirtyTabs.has('general')) {
        promises.push(handleThemeColorSave()); promiseTabs.push('general');
      }

      const results = await Promise.allSettled(promises);

      const failedTabs = new Set<TabName>();
      for (let i = 0; i < results.length; i++) {
        const r = results[i];
        if (r.status !== 'fulfilled' || !r.value) {
          failedTabs.add(promiseTabs[i]);
        }
      }

      for (const tab of dirtyTabs) {
        if (!failedTabs.has(tab)) {
          if (tab === 'advanced') {
            const portChanged = settings?.listen_port !== savedPortRef.current;
            const dataPathChanged = settings?.db_path !== savedDbPathRef.current;
            if (portChanged || dataPathChanged) {
              onToast({ message: t('saveAllPortDataPathWarning'), type: 'warning' });
              continue;
            }
          }
          clearDirty(tab);
        }
      }

      if (failedTabs.size === 0) {
        onToast({ message: t('saveAllSuccess'), type: 'success' });
        return true;
      } else {
        onToast({ message: t('saveAllFailed'), type: 'error' });
        return false;
      }
    } finally {
      savingRef.current = false;
      setSavingSync(false); setSavingPerformance(false); setSavingDockDefaults(false);
      setSavingLLM(false); setSavingLog(false);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const config = await api.exportConfig();
      const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'repoharbor-config.json';
      a.click();
      URL.revokeObjectURL(url);
      onToast({ message: t('configExported'), type: 'success' });
    } catch (e) {
      onToast(toastError(t, e));
    }
    setIsExporting(false);
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_SIZE) {
      onToast({ message: t('fileTooLarge'), type: 'error' });
      e.target.value = '';
      return;
    }
    setImportFile(file);
    e.target.value = '';
    setIsImporting(true);
    try {
      const text = await file.text();
      setImportPreviewLoading(true);
      const diff = await api.previewConfig(text);
      setImportPreview({ diff, json: text });
    } catch (err) {
      onToast(toastError(t, err));
    }
    setImportPreviewLoading(false);
    setIsImporting(false);
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    try {
      await api.importConfig(importPreview.json);
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      setImportFile(null);
      setDirtyTabs(new Set());
      setUnsavedChanges(false);
    } catch (err) {
      onToast(toastError(t, err));
    }
    setImportPreview(null);
  };

  const handleFactoryReset = async () => {
    setFactoryResetLoading(true);
    setFactoryResetProgress(0);
    try {
      const result = await api.factoryReset();
      factoryResetTaskIdRef.current = result.task_id;
      onToast({ message: t('factoryResetStarted'), type: 'info' });
      factoryResetCompleteRef.current = () => {
        setRestartCountdown(5);
        if (restartTimerRef.current) {
          clearInterval(restartTimerRef.current);
          restartTimerRef.current = null;
        }
        const timer = setInterval(() => {
          setRestartCountdown(prev => {
            if (prev === null) return null;
            if (prev <= 1) {
              clearInterval(timer);
              restartTimerRef.current = null;
              const url = window.location.origin;
              let pollAttempts = 0;
              const maxPollAttempts = 30;
              const pollInterval = setInterval(async () => {
                pollAttempts++;
                if (pollAttempts > maxPollAttempts) {
                  clearInterval(pollInterval);
                  pollIntervalRef.current = null;
                  setRestartStatus('timeout');
                  onToast({ message: t('restartTimeout'), type: 'error' });
                  return;
                }
                try {
                  const res = await fetch(`${url}/api/settings`);
                  if (res.ok) {
                    clearInterval(pollInterval);
                    pollIntervalRef.current = null;
                    setRestartStatus('success');
                    window.location.href = url;
                  }
                } catch {
                  // Still restarting
                }
              }, 1000);
              pollIntervalRef.current = pollInterval;
              setRestartStatus('polling');
              return 0;
            }
            return prev - 1;
          });
        }, 1000);
        restartTimerRef.current = timer;
      };
    } catch (err) {
      onToast(toastError(t, err));
      setFactoryResetLoading(false);
      setFactoryResetProgress(0);
    }
  };

  const handleResetDefaults = async () => {
    if (!settings) return;
    const defaults: Partial<Settings> = {
      cache_ttl_days: 7,
      pause_timeout_hours: 24,
      mass_deletion_threshold_percent: 50,
      scheduled_checksum_action: 'pause',
      disk_space_threshold_gb: 1,
      llm_api_format: 'openai',
      llm_endpoint: '',
      llm_model: '',
      llm_api_key: '',
      log_level: 'info',
      log_file_path: '',
      log_rotation_size_mb: 10,
      log_rotation_count: 5,
      webhook_url: '',
      webhook_payload_template: '',
      cache_dir_path: null,
      cache_cleanup_interval: 0,
    };
    try {
      await api.updateSettings(defaults);
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
      setDirtyTabs(new Set());
      setUnsavedChanges(false);
    } catch (e) {
      onToast(toastError(t, e));
    }
    setResetDefaultsOpen(false);
  };

  const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const result = await api.clearCache();
      onToast({ message: t('cacheCleared').replace('{size}', formatBytes(result.freed_bytes)), type: 'success' });
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('running') || msg.includes('conflict')) {
        onToast({ message: t('cacheClearRunning'), type: 'warning' });
      } else {
        onToast({ message: t('cacheClearFailed'), type: 'error' });
      }
    } finally {
      setClearingCache(false);
    }
  };

  const handleSaveToken = async (platform: string) => {
    const token = tokenInputs[platform];
    if (!token) return;
    try {
      await api.setPlatformToken(platform, token);
      setTokenInputs({ ...tokenInputs, [platform]: '' });
      setTokenStatuses({ ...tokenStatuses, [platform]: true });
      onToast({ message: t('platformTokenSaved'), type: 'success' });
      fetchPlatformsAndQuotas();
    } catch (e) {
      onToast(toastError(t, e));
    }
  };

  const handleDeleteToken = async (platform: string) => {
    try {
      await api.deletePlatformToken(platform);
      setTokenStatuses({ ...tokenStatuses, [platform]: false });
      onToast({ message: t('platformTokenDeleted'), type: 'success' });
      fetchPlatformsAndQuotas();
    } catch (e) {
      onToast(toastError(t, e));
    }
  };

  const validateToken = async (platform: string) => {
    const token = tokenInputs[platform];
    // When the input box has a token, verify it first without saving. Only
    // when the platform accepts the token is it stored; an invalid token is
    // never written to storage. When the input box is empty, the already
    // stored token is verified instead.
    setTokenValidating(prev => ({ ...prev, [platform]: true }));
    setTokenValidationMessage(prev => ({ ...prev, [platform]: '' }));
    try {
      if (token && token.trim()) {
        await api.verifyPlatformToken(platform, token);
        // Verify passed: now the token can be saved.
        try {
          await api.setPlatformToken(platform, token);
          setTokenInputs(prev => ({ ...prev, [platform]: '' }));
          setTokenStatuses(prev => ({ ...prev, [platform]: true }));
        } catch (e) {
          logger.error('settings: token save after verify failed:', e);
          setTokenValidationMessage(prev => ({ ...prev, [platform]: t('tokenInvalid') }));
          return;
        }
      } else {
        // No token in the input box: verify the stored token.
        await api.verifyPlatformToken(platform);
      }
      // The platform accepted the token; show the valid message. For a token
      // that was in the input box, the save already updated the status; for a
      // stored token, reflect the stored status.
      setTokenValidationMessage(prev => ({ ...prev, [platform]: t('tokenValid') }));
      setTokenStatuses(prev => ({ ...prev, [platform]: true }));
      fetchPlatformsAndQuotas();
    } catch (e) {
      logger.error('settings: token validation failed:', e);
      // Map the failure to a user-facing message key the same way the account
      // routes do, so the copy matches across the settings page.
      const key = getAccountErrorMessageKey(e);
      const seconds = getAccountErrorRetrySeconds(e);
      const message = seconds !== undefined
        ? t(key).replace('{seconds}', String(seconds))
        : t(key);
      setTokenValidationMessage(prev => ({ ...prev, [platform]: message }));
      // An invalid token or insufficient permissions means the token is
      // wrong; a connection failure means the token may be fine, so the
      // status stays as it was.
      const code = e instanceof ApiRequestError ? e.errorCode : undefined;
      if (code === 'account_invalid_token' || code === 'account_insufficient_permissions') {
        setTokenStatuses(prev => ({ ...prev, [platform]: false }));
        // Clear the input box so the user does not retry the same invalid token.
        setTokenInputs(prev => ({ ...prev, [platform]: '' }));
      }
    } finally {
      setTokenValidating(prev => ({ ...prev, [platform]: false }));
    }
  };

  const handleTogglePlatform = async (platform: string, enabled: boolean) => {
    const prevPlatforms = platforms;
    setPlatforms(prev => prev.map(p => p.platform === platform ? { ...p, enabled } : p));
    try {
      await api.setPlatformEnabled(platform, enabled);
    } catch (e) {
      setPlatforms(prevPlatforms);
      onToast(toastError(t, e));
    }
  };

  const handleBatchToggle = async (enabled: boolean) => {
    const prevPlatforms = platforms;
    setPlatforms(prev => prev.map(p => selectedPlatforms.has(p.platform) ? { ...p, enabled } : p));
    try {
      await Promise.all(
        [...selectedPlatforms].map(platform => api.setPlatformEnabled(platform, enabled))
      );
    } catch (e) {
      setPlatforms(prevPlatforms);
      onToast(toastError(t, e));
    }
    setSelectedPlatforms(new Set());
  };

  useEffect(() => {
    isDialogOpenRef.current = !!(restartStatus || showDataPathPicker || showCachePathPicker || importPreview || factoryResetOpen || pendingTab || importPreviewLoading || resetDefaultsOpen || schedulerConfirmOpen);
    saveHandlerRef.current = unsavedChanges ? handleSaveAll : (currentTab === 'sync' ? handleProgramSave : currentTab === 'advanced' ? handleAdvancedSave : null);
  });

  useEffect(() => {
    if (currentTab === 'sync' && gitStatus === null) {
      api.gitCheck()
        .then(setGitStatus)
        .catch(() => setGitStatus({ available: false, version: null }));
    }
  }, [currentTab, gitStatus]);

  useEffect(() => {
    const handleFocus = (e: FocusEvent) => {
      const target = e.target as HTMLElement;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
        focusedFieldRef.current = { element: target, value: target.value };
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isDialogOpenRef.current) return;
      const target = e.target as HTMLElement;
      if (e.key === 'Escape') {
        if (focusedFieldRef.current && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
          const { element, value } = focusedFieldRef.current;
          const proto = element instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) {
            setter.call(element, value);
            element.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            element.value = value;
          }
          e.preventDefault();
        }
      } else if (e.key === 'Enter' && !e.ctrlKey && !e.shiftKey && !e.metaKey) {
        if (target instanceof HTMLInputElement && target.type !== 'hidden' && !target.readOnly) {
          e.preventDefault();
          saveHandlerRef.current?.();
        }
      } else if ((e.key === 's' || e.key === 'S') && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        saveHandlerRef.current?.();
      }
    };
    document.addEventListener('focus', handleFocus, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('focus', handleFocus, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  if (tab && !validTabs.includes(tab as TabName) && !(tab in oldTabMap)) {
    return <Navigate to="/settings/general" replace />;
  }
  if (tab && tab in oldTabMap) {
    return <Navigate to={`/settings/${oldTabMap[tab]}`} replace />;
  }

  if (!settings && settingsError) return (
    <Box>
      <Alert severity="error" sx={{ mb: 2 }}
        action={<Button color="inherit" variant="outlined" size="small" onClick={async () => {
          if (retryAction) {
            await retryAction();
            setRetryAction(null);
          } else {
            setSettingsError(false);
            window.location.reload();
          }
        }}>{t('retry')}</Button>}>
        {t('dashboardError')}
      </Alert>
    </Box>
  );

  if (!settings || loadingMinTime) return (
    <Box sx={{ px: 3, pt: 2 }}>
      <Skeleton variant="text" width={200} height={32} />
      <Skeleton variant="rectangular" width="100%" height={48} sx={{ mt: 2 }} />
      <Skeleton variant="rectangular" width="100%" height={300} sx={{ mt: 2, borderRadius: 1 }} />
    </Box>
  );

  return (
    <ErrorBoundary>
    <PageContainer>
      <PageHeader title={t('navSettings')} />

      <Box sx={{ pb: 1 }}>
        <TextField
          size="small"
          placeholder={t('searchSettings')}
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          sx={(theme) => ({ width: '100%', maxWidth: theme.spacing(50) })}
        />
        {searchQuery.trim() && searchResults.length > 0 && (
          <Box sx={(theme) => ({ mt: 1, p: 1, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 1, maxWidth: theme.spacing(50) })}>
            {searchResults.map(r => (
              <ListItemButton
                key={r.key}
                onClick={() => handleSearchClick(r.tab, r.elementId)}
                aria-label={r.label}
                sx={{ py: 0.5, px: 1, borderRadius: 0.5 }}
              >
                <Typography variant="body2">{r.label}</Typography>
              </ListItemButton>
            ))}
          </Box>
        )}
        {searchQuery.trim() && searchResults.length === 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
            {t('noResultsFound')}
          </Typography>
        )}
      </Box>

      <Box sx={{ borderBottom: 1, borderColor: 'divider' }}>
        <Tabs value={currentTab} onChange={(_, v: string) => {
          if (unsavedChanges && v !== currentTab) {
            setPendingTab(v);
          } else {
            navigate(`/settings/${v}`);
          }
        }} variant="scrollable" scrollButtons="auto">
          <Tab value="general" label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('settingsTabGeneral')}{dirtyTabs.has('general') && <Box component="span" sx={{ color: 'warning.main', fontSize: '0.8em' }}>●</Box>}</Box>} icon={<TuneOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="docks" label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('settingsTabDocks')}{dirtyTabs.has('docks') && <Box component="span" sx={{ color: 'warning.main', fontSize: '0.8em' }}>●</Box>}</Box>} icon={<FolderOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="sync" label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('settingsTabSync')}{dirtyTabs.has('sync') && <Box component="span" sx={{ color: 'warning.main', fontSize: '0.8em' }}>●</Box>}</Box>} icon={<SyncOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="advanced" label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('settingsTabAdvanced')}{dirtyTabs.has('advanced') && <Box component="span" sx={{ color: 'warning.main', fontSize: '0.8em' }}>●</Box>}</Box>} icon={<SettingsOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
        </Tabs>
      </Box>

        <TabPanel value={currentTab} index="general">
          <Card sx={{ transition: 'none', '&:hover': { transform: 'none' } }}>
            <CardContent>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <Chip size="small" color="success" variant="outlined" label={t('saveMethodInstant')} />
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
            <Box id="setting-theme" sx={highlightedSetting === 'setting-theme' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
            <FormField label={t('theme')}>
              <Select size="small" value={settings.theme || ''} onChange={e => handleInstantSave('theme', e.target.value || null)}>
                <MenuItem value="">{t('themeSystem')}</MenuItem>
                <MenuItem value="light">{t('themeLight')}</MenuItem>
                <MenuItem value="dark">{t('themeDark')}</MenuItem>
                <MenuItem value="custom">{t('customTheme')}</MenuItem>
              </Select>
            </FormField>
          </Box>
            <Collapse in={settings.theme === 'custom'}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, pl: 2, borderLeft: 1, borderColor: 'divider' }}>
              <Typography variant="subtitle2" color="text.secondary">{t('settingsThemeEditor')}</Typography>
              <FormField label={t('settingsPrimaryColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: 1, border: 1, borderColor: 'divider', overflow: 'hidden', flexShrink: 0 }}>
                    <input type="color" aria-label={t('settingsPrimaryColor')} value={customColors.primary} onChange={e => handleThemeColorChange('primary', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} style={{ width: '100%', height: '100%', border: 'none', cursor: 'pointer', padding: 0 }} />
                  </Box>
                  <TextField size="small" value={customColors.primary} onChange={e => handleThemeColorChange('primary', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.primary)} helperText={!isValidHex(customColors.primary) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <FormField label={t('settingsSecondaryColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: 1, border: 1, borderColor: 'divider', overflow: 'hidden', flexShrink: 0 }}>
                    <input type="color" aria-label={t('settingsSecondaryColor')} value={customColors.secondary} onChange={e => handleThemeColorChange('secondary', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} style={{ width: '100%', height: '100%', border: 'none', cursor: 'pointer', padding: 0 }} />
                  </Box>
                  <TextField size="small" value={customColors.secondary} onChange={e => handleThemeColorChange('secondary', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.secondary)} helperText={!isValidHex(customColors.secondary) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <FormField label={t('settingsBackgroundColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box sx={{ width: 40, height: 40, borderRadius: 1, border: 1, borderColor: 'divider', overflow: 'hidden', flexShrink: 0 }}>
                    <input type="color" aria-label={t('settingsBackgroundColor')} value={customColors.background} onChange={e => handleThemeColorChange('background', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} style={{ width: '100%', height: '100%', border: 'none', cursor: 'pointer', padding: 0 }} />
                  </Box>
                  <TextField size="small" value={customColors.background} onChange={e => handleThemeColorChange('background', e.target.value)} onBlur={handleThemeColorBlur} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.background)} helperText={!isValidHex(customColors.background) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="outlined" onClick={handleThemeColorReset} disabled={settings.theme !== 'custom'}>{t('settingsResetToDefault')}</Button>
              </Box>
            </Box>
            </Collapse>
            <Divider sx={{ my: 2 }} />
            <Box id="setting-language" sx={highlightedSetting === 'setting-language' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
            <FormField label={t('language')}>
              <Select size="small" value={settings.language || 'en'} onChange={e => handleInstantSave('language', e.target.value)}>
                <MenuItem value="en">{t('english')}</MenuItem>
                <MenuItem value="zh">{t('chinese')}</MenuItem>
              </Select>
            </FormField>
          </Box>
          <Box id="setting-font-size" sx={highlightedSetting === 'setting-font-size' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
            <FormField label={t('fontSize')}>
              <Select size="small" value={fontSize} onChange={e => handleInstantSave('font_size', e.target.value)}>
                <MenuItem value="small">{t('fontSizeSmall')}</MenuItem>
                <MenuItem value="base">{t('fontSizeMedium')}</MenuItem>
                <MenuItem value="large">{t('fontSizeLarge')}</MenuItem>
              </Select>
            </FormField>
            <FormField label={t('useDockBar')} helpText={t('dockBarSettingHint')}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Switch
                  checked={useDockBar}
                  onChange={(_, checked) => setUseDockBar(checked)}
                  size="small"
                />
              </Box>
            </FormField>
          </Box>
            <Divider sx={{ my: 2 }} />
            <FormField label={t('settingsDefaultLandingPage')}>
              <Select size="small" value={settings.default_landing_page || 'dashboard'} onChange={e => handleInstantSave('default_landing_page', e.target.value)}>
                <MenuItem value="dashboard">{t('navDashboard')}</MenuItem>
                <MenuItem value="repositories">{t('navRepositories')}</MenuItem>
                <MenuItem value="sync-items">{t('navSyncItems')}</MenuItem>
                <MenuItem value="tasks">{t('navTaskHistory')}</MenuItem>
                <MenuItem value="docks">{t('navDocks')}</MenuItem>
                <MenuItem value="settings">{t('navSettings')}</MenuItem>
              </Select>
            </FormField>
            <FormField label={t('syncItemEditorMode')} helpText={t('syncItemEditorModeHint')}>
              <Select size="small" value={settings.sync_item_editor_mode || 'stepper'} onChange={e => handleInstantSave('sync_item_editor_mode', e.target.value)}>
                <MenuItem value="stepper">{t('editorModeStepper')}</MenuItem>
                <MenuItem value="single-page">{t('editorModeSinglePage')}</MenuItem>
              </Select>
            </FormField>
            <Box id="setting-auto-start" sx={highlightedSetting === 'setting-auto-start' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
            <FormField label={t('autoStart')} helpText={isLinuxServer ? t('platformNotSupported') : undefined}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Switch checked={settings.auto_start} onChange={handleAutoStartToggle} disabled={isLinuxServer} size="small" />
              </Box>
            </FormField>
          </Box>
          </Box>
            {/* The fleet (collections) block (design §5.6, CT6): three keys,
                each an instant save. Removal never deletes anything
                (§5.4/D8/INV-RC-5) — even the `ask` behavior only confirms. */}
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>{t('collectionSettingsSection')}</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
              <Box id="setting-collection-removal" sx={highlightedSetting === 'setting-collection-removal' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('collectionSettingsRemovalBehavior')} helpText={t('collectionSettingsRemovalHint')}>
                  <Select size="small" value={settings.collection_removal_behavior ?? 'remove_only'} onChange={e => handleInstantSave('collection_removal_behavior', e.target.value)}>
                    <MenuItem value="remove_only">{t('collectionRemovalRemoveOnly')}</MenuItem>
                    <MenuItem value="ask">{t('collectionSettingsRemovalAsk')}</MenuItem>
                  </Select>
                </FormField>
              </Box>
              <Box id="setting-collection-panel" sx={highlightedSetting === 'setting-collection-panel' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('collectionSettingsPanelVisible')} helpText={t('collectionSettingsPanelVisibleHint')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Switch
                      checked={settings.collection_panel_visible ?? true}
                      onChange={(_, checked) => handleInstantSave('collection_panel_visible', checked)}
                      size="small"
                      slotProps={{ input: { role: 'switch', 'aria-label': t('collectionSettingsPanelVisible') } }}
                    />
                  </Box>
                </FormField>
              </Box>
              <Box id="setting-collection-recursive" sx={highlightedSetting === 'setting-collection-recursive' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('collectionSettingsFilterRecursive')} helpText={t('collectionSettingsFilterRecursiveHint')}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Switch
                      checked={settings.collection_filter_recursive ?? true}
                      onChange={(_, checked) => handleInstantSave('collection_filter_recursive', checked)}
                      size="small"
                      slotProps={{ input: { role: 'switch', 'aria-label': t('collectionSettingsFilterRecursive') } }}
                    />
                  </Box>
                </FormField>
              </Box>
            </Box>
          {guidedTours && <ToursSettingsSection />}
            </CardContent>
          </Card>
        </TabPanel>

        <TabPanel value={currentTab} index="sync">
          <Card sx={{ transition: 'none', '&:hover': { transform: 'none' } }}>
            <CardContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('apiQuota')}</Typography>
              {platforms.length > 0 ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                  {selectedPlatforms.size > 0 && (
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      <Button size="small" variant="outlined" onClick={() => handleBatchToggle(true)}>{t('batchEnable')}</Button>
                      <Button size="small" variant="outlined" color="error" onClick={() => handleBatchToggle(false)}>{t('batchDisable')}</Button>
                    </Box>
                  )}
                  {platforms.map(p => {
                    const q = platformQuotas[p.platform];
                    const cd = countdowns[p.platform];
                    return (
                      <Box key={p.platform} sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1, bgcolor: 'action.hover', borderRadius: 1, border: 1, borderColor: 'divider' }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                          <Checkbox id={`batch-select-${p.platform}`} size="small" checked={selectedPlatforms.has(p.platform)} onChange={() => {
                            setSelectedPlatforms(prev => {
                              const next = new Set(prev);
                              if (next.has(p.platform)) next.delete(p.platform);
                              else next.add(p.platform);
                              return next;
                            });
                          }} />
                          <Typography component="label" htmlFor={`batch-select-${p.platform}`} variant="body2" sx={{ minWidth: 120, flexShrink: 0, fontWeight: 600 }}>{platformDisplayName(p.platform)}</Typography>
                          <Switch checked={p.enabled} onChange={e => handleTogglePlatform(p.platform, e.target.checked)} size="small" />
                          <Typography variant="caption" color="text.secondary">{p.enabled ? t('platformEnabled') : t('platformDisabled')}</Typography>
                        </Box>
                        {q && q.remaining != null && q.limit != null ? (
                          <>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                              <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('quotaRemaining')}</Typography>
                              <Typography sx={{
                                fontWeight: 600,
                                color: q.remaining <= Math.max(5, Math.floor(q.limit * 0.1))
                                  ? 'error.main'
                                  : q.remaining <= Math.max(10, Math.floor(q.limit * 0.2))
                                    ? 'warning.main'
                                    : 'success.main',
                              }}>
                                {q.remaining}/{q.limit}
                              </Typography>
                            </Box>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                              <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('quotaResetIn')}</Typography>
                              <Typography component="span" variant="fontMono" sx={{ fontSize: '0.6875rem' }}>
                                {cd != null && cd > 0
                                  ? `${Math.floor(cd / 60)}m ${cd % 60}s`
                                  : '—'}
                              </Typography>
                            </Box>
                            {q.remaining <= Math.max(5, Math.floor(q.limit * 0.1)) && (
                              <Typography variant="caption" color="error.main">{t('quotaLowWarning')}</Typography>
                            )}
                          </>
                        ) : (
                          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                            <Typography variant="caption" color="text.secondary">{t('quotaUnknown')}</Typography>
                          </Box>
                        )}
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 1 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('platformToken')}</Typography>
                            <TextField
                              size="small"
                              type="password"
                              fullWidth
                              placeholder={tokenStatuses[p.platform] ? '••••••••' : t('platformTokenHint').replace('{platform}', platformDisplayName(p.platform))}
                              value={tokenInputs[p.platform] || ''}
                              onChange={e => setTokenInputs({ ...tokenInputs, [p.platform]: e.target.value })}
                            />
                            <Button size="small" variant="outlined" onClick={() => validateToken(p.platform)} disabled={!!tokenValidating[p.platform]} startIcon={tokenValidating[p.platform] ? undefined : <CheckCircleOutlined />} sx={{ flexShrink: 0, minWidth: 'max-content' }}>
                              {tokenValidating[p.platform] ? <CircularProgress size={18} /> : t('validateToken')}
                            </Button>
                          </Box>
                          <ButtonBar sx={{ mt: 0.5 }}>
                            <Button size="small" variant="contained" onClick={() => handleSaveToken(p.platform)} disabled={!tokenInputs[p.platform]} startIcon={<SaveOutlined />}>{t('save')}</Button>
                            {tokenStatuses[p.platform] && (
                              <Button size="small" variant="contained" color="error" onClick={() => handleDeleteToken(p.platform)} startIcon={<DeleteOutlined />}>{t('delete')}</Button>
                            )}
                            {tokenValidationMessage[p.platform] && (
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                {tokenStatuses[p.platform] ? <CheckCircleOutlined color="success" fontSize="small" /> : <ErrorOutlined color="error" fontSize="small" />}
                                <Typography variant="caption" color={tokenStatuses[p.platform] ? 'success.main' : 'error.main'}>
                                  {tokenValidationMessage[p.platform]}
                                </Typography>
                              </Box>
                            )}
                          </ButtonBar>
                        </Box>
                      </Box>
                    );
                  })}
                  <Button size="small" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</Button>
                </Box>
              ) : (
                <EmptyState
                  title={t('quotaUnknown')}
                  action={<Button size="small" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</Button>}
                />
              )}
            </Box>

            <Divider sx={{ my: 2 }} />
            <PlatformAccountsSection onToast={onToast} />

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 1, color: 'text.secondary' }}>{t('selfHostedGitlabConfig')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('selfHostedGitlabConfigDesc')}</Typography>
              {gitlabInstances.length > 0 ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mb: 2 }}>
                  {gitlabInstances.map(host => (
                    <Box key={host} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip size="small" label={host} variant="outlined" />
                      <Button size="small" color="error" onClick={() => handleRemoveGitlabInstance(host)} disabled={savingGitlab}>{t('removeGitlabInstance')}</Button>
                    </Box>
                  ))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('noGitlabInstances')}</Typography>
              )}
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField
                  size="small"
                  fullWidth
                  placeholder={t('gitlabInstanceHost')}
                  value={newGitlabHost}
                  onChange={e => setNewGitlabHost(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && newGitlabHost.trim()) handleAddGitlabInstance(); }}
                />
                <Button size="small" variant="contained" onClick={handleAddGitlabInstance} disabled={!newGitlabHost.trim() || savingGitlab}>
                  {savingGitlab ? t('saving') : t('addGitlabInstance')}
                </Button>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="subtitle2" sx={{ color: 'text.secondary' }}>{t('tierSaveRequired')}</Typography>
                <Chip size="small" color="warning" variant="outlined" label={t('saveMethodManual')} />
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <Box id="setting-scheduler-interval" sx={highlightedSetting === 'setting-scheduler-interval' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('schedulerInterval')} helpText={schedulerInterval < 60 ? t('schedulerIntervalLowWarning') : t('schedulerIntervalHint')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField
                      size="small"
                      type="number"
                      inputProps={{ min: 10 }}
                      sx={{ width: t => t.spacing(15) }}
                      value={schedulerInterval}
                      onChange={e => { setSchedulerInterval(safeNumber(e.target.value, 60)); markDirty('sync'); }}
                      onBlur={() => {
                        if (schedulerInterval < 10) {
                          onToast({ message: t('syncIntervalWarning'), type: 'warning' });
                          setSchedulerInterval(10);
                        }
                      }}
                    />
                  </Box>
                </FormField>
              </Box>
                <FormField id="setting-cache-ttl" label={t('cacheTtl')} helpText={t('settingsHelpCacheTtlDays')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} value={settings.cache_ttl_days} onChange={e => { setSettings({ ...settings, cache_ttl_days: safeNumber(e.target.value, settings.cache_ttl_days) }); markDirty('sync'); }} />
                </FormField>
                <FormField id="setting-pause-timeout" label={t('pauseTimeout')} helpText={t('settingsHelpPauseTimeoutHours')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} value={settings.pause_timeout_hours} onChange={e => { setSettings({ ...settings, pause_timeout_hours: safeNumber(e.target.value, settings.pause_timeout_hours) }); markDirty('sync'); }} />
                </FormField>
                <FormField id="setting-git-path" label={t('gitPath')} helpText={t('gitPathHint')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" fullWidth placeholder={t('gitPathHint')} value={settings.git_path || ''} onChange={e => { setSettings({ ...settings, git_path: e.target.value }); markDirty('sync'); setGitStatus(null); }} />
                    {gitStatus && (
                      <Chip
                        size="small"
                        color={gitStatus.available ? 'success' : 'error'}
                        label={gitStatus.available ? (gitStatus.version || t('gitAvailable')) : t('gitNotAvailable')}
                        variant="outlined"
                      />
                    )}
                  </Box>
                </FormField>
                <FormField id="setting-default-proxy" label={t('defaultProxy')} helpText={t('settingsHelpDefaultProxy')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderDefaultProxy')} value={settings.default_proxy || ''} onChange={e => { setSettings({ ...settings, default_proxy: e.target.value }); markDirty('sync'); }} />
                </FormField>
                <FormField label={t('scheduledChecksumAction')} helpText={t('scheduledChecksumActionHint')}>
                  <Select size="small" value={settings.scheduled_checksum_action || 'skip_mismatched'} onChange={e => { setSettings({ ...settings, scheduled_checksum_action: e.target.value }); markDirty('sync'); }}>
                    <MenuItem value="skip_mismatched">{t('skipMismatched')}</MenuItem>
                    <MenuItem value="overwrite">{t('overwriteFiles')}</MenuItem>
                    <MenuItem value="keep_existing">{t('keepExisting')}</MenuItem>
                  </Select>
                </FormField>
                <FormField id="setting-mass-deletion-threshold" label={t('massDeletionThreshold')} helpText={t('settingsHelpMassDeletionThreshold')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} inputProps={{ min: 1, max: 100 }} value={settings.mass_deletion_threshold_percent ?? 50} onChange={e => { setSettings({ ...settings, mass_deletion_threshold_percent: safeNumber(e.target.value, settings.mass_deletion_threshold_percent ?? 50) }); markDirty('sync'); }} />
                </FormField>
                <FormField id="setting-disk-space-threshold" label={t('diskSpaceThreshold')} helpText={t('diskSpaceThresholdHint')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} inputProps={{ min: 1 }} value={settings.disk_space_threshold_gb ?? 1} onChange={e => { setSettings({ ...settings, disk_space_threshold_gb: safeNumber(e.target.value, settings.disk_space_threshold_gb ?? 1) }); markDirty('sync'); }} />
                </FormField>
                <FormField id="setting-default-sync-frequency" label={t('defaultSyncFrequencyGlobal')} helpText={t('dockDefaultSyncFrequencyHint')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                    <FilterSelect
                      label={t('defaultSyncFrequencyGlobal')}
                      value={(() => {
                        const f = settings.default_sync_frequency || '';
                        if (f === '' || f === MANUAL_FREQUENCY_VALUE) return MANUAL_FREQUENCY_VALUE;
                        const isPreset = FREQUENCY_OPTIONS.some(o => o.value === f);
                        return isPreset ? f : CUSTOM_FREQUENCY_VALUE;
                      })()}
                      onChange={(v) => {
                        if (v === CUSTOM_FREQUENCY_VALUE) {
                          setSettings({ ...settings, default_sync_frequency: '' });
                        } else if (v === MANUAL_FREQUENCY_VALUE) {
                          setSettings({ ...settings, default_sync_frequency: '' });
                        } else {
                          setSettings({ ...settings, default_sync_frequency: v });
                        }
                        markDirty('sync');
                      }}
                      minWidth={180}
                      ariaLabel={t('defaultSyncFrequencyGlobal')}
                    >
                      {FREQUENCY_OPTIONS.map((opt) => (
                        <MenuItem key={opt.value} value={opt.value}>{t(opt.labelKey)}</MenuItem>
                      ))}
                    </FilterSelect>
                    {(() => {
                      const f = settings.default_sync_frequency || '';
                      const isPreset = FREQUENCY_OPTIONS.some(o => o.value === f);
                      const isManualOrEmpty = f === '' || f === MANUAL_FREQUENCY_VALUE;
                      if (isManualOrEmpty || isPreset) return null;
                      return (
                        <TextField
                          size="small"
                          value={f}
                          onChange={e => { setSettings({ ...settings, default_sync_frequency: e.target.value }); markDirty('sync'); }}
                          placeholder={t('dockDefaultSyncFrequencyHint')}
                          sx={{ flexGrow: 1, minWidth: 140 }}
                        />
                      );
                    })()}
                  </Box>
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button variant={unsavedChanges ? "outlined" : "contained"} onClick={async () => { if (await handleProgramSave()) clearDirty('sync'); }} disabled={savingSync}>{savingSync ? t('saving') : t('save')}</Button>
                  <Button variant="outlined" onClick={() => setResetDefaultsOpen(true)}>{t('resetDefaults')}</Button>
                </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-performance" sx={{ ...(highlightedSetting === 'setting-performance' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}) }}>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('settingsPerformanceTuning')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField id="setting-max-concurrent-syncs" label={t('settingsMaxConcurrentSyncs')}>
                  <TextField
                    size="small"
                    type="number"
                    sx={{ width: t => t.spacing(15) }}
                    inputProps={{ min: 1, max: 32 }}
                    value={performanceSettings.maxConcurrentSyncs}
                    onChange={e => {
                      const v = safeNumber(e.target.value, performanceSettings.maxConcurrentSyncs);
                      setPerformanceSettings({ ...performanceSettings, maxConcurrentSyncs: Math.max(1, Math.min(32, v)) });
                      markDirty('sync');
                    }}
                  />
                </FormField>
                <FormField id="setting-sync-timeout-minutes" label={t('settingsSyncTimeoutMinutes')}
                  helpText={(() => {
                    const mins = performanceSettings.syncTimeoutMinutes;
                    if (mins < 60) return t('syncTimeoutHumanReadable').replace('{value}', String(mins));
                    const hours = Math.floor(mins / 60);
                    const minutes = mins % 60;
                    return (hours === 1 ? t('syncTimeoutHumanReadableHour') : t('syncTimeoutHumanReadableHours')).replace('{hours}', String(hours)).replace('{minutes}', String(minutes));
                  })()}
                >
                  <TextField
                    size="small"
                    type="number"
                    sx={{ width: t => t.spacing(15) }}
                    inputProps={{ min: 1, max: 1440 }}
                    value={performanceSettings.syncTimeoutMinutes}
                    onChange={e => {
                      const v = safeNumber(e.target.value, performanceSettings.syncTimeoutMinutes);
                      setPerformanceSettings({ ...performanceSettings, syncTimeoutMinutes: Math.max(1, Math.min(1440, v)) });
                      markDirty('sync');
                    }}
                  />
                </FormField>
                <FormField id="setting-max-retry-attempts" label={t('settingsMaxRetryAttempts')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} value={performanceSettings.maxRetryAttempts} onChange={e => { setPerformanceSettings({ ...performanceSettings, maxRetryAttempts: safeNumber(e.target.value, performanceSettings.maxRetryAttempts) }); markDirty('sync'); }} />
                </FormField>
                <FormField id="setting-max-concurrent-release-syncs" label={t('settingsMaxConcurrentReleaseSyncs')} helpText={t('settingsHelpMaxConcurrentReleaseSyncs')}>
                  <TextField
                    size="small"
                    type="number"
                    sx={{ width: t => t.spacing(15) }}
                    inputProps={{ min: 1, max: 100 }}
                    value={performanceSettings.maxConcurrentReleaseSyncs}
                    onChange={e => {
                      const v = safeNumber(e.target.value, performanceSettings.maxConcurrentReleaseSyncs);
                      setPerformanceSettings({ ...performanceSettings, maxConcurrentReleaseSyncs: Math.max(1, Math.min(100, v)) });
                      markDirty('sync');
                    }}
                    error={performanceSettings.maxConcurrentReleaseSyncs < 1 || performanceSettings.maxConcurrentReleaseSyncs > 100}
                    helperText={performanceSettings.maxConcurrentReleaseSyncs < 1 || performanceSettings.maxConcurrentReleaseSyncs > 100 ? t('settingsMaxConcurrentReleaseSyncsInvalid') : undefined}
                  />
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button variant={unsavedChanges ? "outlined" : "contained"} onClick={async () => { if (await handlePerformanceSave()) clearDirty('sync'); }} disabled={savingPerformance || performanceSettings.maxConcurrentReleaseSyncs < 1 || performanceSettings.maxConcurrentReleaseSyncs > 100}>{savingPerformance ? t('saving') : t('save')}</Button>
                </Box>
              </Box>
            </Box>
          </Box>
            </CardContent>
          </Card>
        </TabPanel>

        <TabPanel value={currentTab} index="docks">
          <Card sx={{ transition: 'none', '&:hover': { transform: 'none' } }}>
            <CardContent>
            <Alert severity="info" sx={{ mb: 3 }}>
              <AlertTitle>{t('dockMigratedAlert')}</AlertTitle>
              <MuiLink component={RouterLink} to="/docks" underline="hover">
                {t('goToDocksPage')}
              </MuiLink>
            </Alert>

            <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('dockDefaultsSectionTitle')}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('dockDefaultsSectionDescription')}</Typography>
            <Box sx={(theme) => ({ display: 'flex', flexDirection: 'column', gap: 2, mb: 3, maxWidth: theme.spacing(75) })}>
              <FormField label={t('dockDefaultNamingStrategy')}>
                <TextField size="small" fullWidth value={dockDefaults.namingStrategy} onChange={e => { setDockDefaults({ ...dockDefaults, namingStrategy: e.target.value }); markDirty('docks'); }} placeholder={t('settingsPlaceholderNamingStrategy')} />
              </FormField>
              <FormField label={t('dockDefaultProxy')}>
                <TextField size="small" fullWidth value={dockDefaults.proxy} onChange={e => { setDockDefaults({ ...dockDefaults, proxy: e.target.value }); markDirty('docks'); }} placeholder={t('dockDefaultProxyPlaceholder')} />
              </FormField>
              <FormField label={t('dockDefaultSyncFrequency')} helpText={t('dockDefaultSyncFrequencyHint')}>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                  <FilterSelect
                    label={t('dockDefaultSyncFrequency')}
                    value={(() => {
                      const f = dockDefaults.syncFrequency || '';
                      if (f === '' || f === MANUAL_FREQUENCY_VALUE) return MANUAL_FREQUENCY_VALUE;
                      const isPreset = FREQUENCY_OPTIONS.some(o => o.value === f);
                      return isPreset ? f : CUSTOM_FREQUENCY_VALUE;
                    })()}
                    onChange={(v) => {
                      if (v === CUSTOM_FREQUENCY_VALUE) {
                        setDockDefaults({ ...dockDefaults, syncFrequency: '' });
                      } else if (v === MANUAL_FREQUENCY_VALUE) {
                        setDockDefaults({ ...dockDefaults, syncFrequency: '' });
                      } else {
                        setDockDefaults({ ...dockDefaults, syncFrequency: v });
                      }
                      markDirty('docks');
                    }}
                    minWidth={180}
                    ariaLabel={t('dockDefaultSyncFrequency')}
                  >
                    {FREQUENCY_OPTIONS.map((opt) => (
                      <MenuItem key={opt.value} value={opt.value}>{t(opt.labelKey)}</MenuItem>
                    ))}
                  </FilterSelect>
                  {(() => {
                    const f = dockDefaults.syncFrequency || '';
                    const isPreset = FREQUENCY_OPTIONS.some(o => o.value === f);
                    const isManualOrEmpty = f === '' || f === MANUAL_FREQUENCY_VALUE;
                    // Show the free-text field only when the user picked "custom"
                    // (not a preset, not manual/empty): they type their own interval.
                    if (isManualOrEmpty || isPreset) return null;
                    return (
                      <TextField
                        size="small"
                        value={f}
                        onChange={e => { setDockDefaults({ ...dockDefaults, syncFrequency: e.target.value }); markDirty('docks'); }}
                        placeholder={t('dockDefaultSyncFrequencyHint')}
                        sx={{ flexGrow: 1, minWidth: 140 }}
                      />
                    );
                  })()}
                </Box>
              </FormField>
              <Box>
                <Button variant={unsavedChanges ? "outlined" : "contained"} onClick={async () => { if (await handleDockDefaultsSave()) clearDirty('docks'); }} disabled={savingDockDefaults} startIcon={<SaveOutlined />}>{savingDockDefaults ? t('saving') : t('save')}</Button>
              </Box>
            </Box>

            <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('pathOverlapDiagnostics')}</Typography>
            {pathOverlaps.size === 0 ? (
              <Alert severity="success">{t('noPathOverlaps')}</Alert>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {[...pathOverlaps.entries()].map(([dockId, overlaps]) => (
                  <Box key={dockId}>
                    {overlaps.map((overlap, idx) => (
                      <Alert key={idx} severity="warning" sx={{ mb: 0.5 }}>
                        {docks.find(d => d.id === dockId)?.name} ↔ {overlap.dockName} ({overlap.dockPath}) — {overlap.relation}
                      </Alert>
                    ))}
                  </Box>
                ))}
              </Box>
            )}
            </CardContent>
          </Card>
        </TabPanel>

        <TabPanel value={currentTab} index="advanced">
          <Card sx={{ transition: 'none', '&:hover': { transform: 'none' } }}>
            <CardContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Switch checked={schedulerStatus?.enabled ?? false} size="small" onChange={async (e) => {
                if (!schedulerStatus) return;
                const nextEnabled = e.target.checked;
                if (!nextEnabled) {
                  try {
                    const summary = await api.getDashboardSummary();
                    if (summary.status_counts.in_progress > 0) {
                      setSchedulerRunningCount(summary.status_counts.in_progress);
                      setSchedulerConfirmOpen(true);
                      return;
                    }
                  } catch (err) {
                    logger.warn('settings: failed to check running tasks before scheduler toggle:', err);
                  }
                }
                try {
                  await api.toggleScheduler(nextEnabled);
                  await refreshScheduler();
                  onToast({ message: nextEnabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast'), type: 'success' });
                } catch (err) {
                  logger.error('settings: failed to toggle scheduler:', err);
                  await refreshScheduler();
                  onToast({ message: t('schedulerToggleFailed'), type: 'error' });
                }
              }} />
              <Typography variant="body2">{t('schedulerRunning')}</Typography>
            </Box>
            <Dialog open={schedulerConfirmOpen} onClose={() => setSchedulerConfirmOpen(false)}>
              <DialogTitle>{t('confirmDisableScheduler')}</DialogTitle>
              <DialogContent>
                <Typography>{t('confirmDisableSchedulerMsg').replace('{count}', String(schedulerRunningCount))}</Typography>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => setSchedulerConfirmOpen(false)}>{t('cancel')}</Button>
                <Button color="error" variant="contained" onClick={async () => {
                  setSchedulerConfirmOpen(false);
                  try {
                    await api.toggleScheduler(false);
                    await refreshScheduler();
                    onToast({ message: t('schedulerDisabledToast'), type: 'success' });
                  } catch (err) {
                    logger.error('settings: failed to toggle scheduler:', err);
                    await refreshScheduler();
                    onToast({ message: t('schedulerToggleFailed'), type: 'error' });
                  }
                }}>{t('confirmDisableScheduler')}</Button>
              </DialogActions>
            </Dialog>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="subtitle2" sx={{ color: 'text.secondary' }}>{t('tierRestartRequired')}</Typography>
                <Chip size="small" color="warning" variant="outlined" label={t('saveMethodManual')} />
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <Box id="setting-listen-port" sx={highlightedSetting === 'setting-listen-port' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('listenPort')} helpText={t('settingsHelpListenPort')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" type="number" inputProps={{ min: 1, max: 65535 }} sx={{ width: t => t.spacing(15) }} value={settings.listen_port ?? 8427} onChange={e => { const port = safeNumber(e.target.value, settings.listen_port ?? 8427); setSettings({ ...settings, listen_port: port >= 1 && port <= 65535 ? port : settings.listen_port ?? 8427 }); markDirty('advanced'); }} />
                    <Button variant="contained" onClick={handlePortSaveAndRestart} disabled={savingPort || restartCountdown !== null} startIcon={<RestartAltOutlined />}>{savingPort ? t('saving') : t('saveAndRestart')}</Button>
                  </Box>
                </FormField>
              </Box>
                <Box id="setting-db-path" sx={highlightedSetting === 'setting-db-path' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}}>
                <FormField label={t('dataPath')} helpText={t('settingsHelpDbPath')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" fullWidth value={settings.db_path || ''} onChange={e => { setSettings({ ...settings, db_path: e.target.value }); markDirty('advanced'); }} placeholder={t('dataPathPlaceholder')} />
                    <ButtonBar>
                      <Button variant="outlined" onClick={() => setShowDataPathPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />}>{t('browse')}</Button>
                      <Button variant="contained" onClick={handleDataPathSaveAndRestart} disabled={savingDataPath || restartCountdown !== null} startIcon={<RestartAltOutlined />}>{savingDataPath ? t('saving') : t('saveAndRestart')}</Button>
                    </ButtonBar>
                  </Box>
                </FormField>
              </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-cache">
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('cacheDirPath')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField label={t('cacheDirPath')} helpText={t('cacheDirPathHelp')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" fullWidth value={settings.cache_dir_path || ''} onChange={e => { setSettings({ ...settings, cache_dir_path: e.target.value }); markDirty('advanced'); }} placeholder={t('cacheDirPathPlaceholder')} />
                    <Button variant="outlined" onClick={() => setShowCachePathPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />} sx={{ flexShrink: 0, minWidth: 'max-content' }}>{t('browse')}</Button>
                  </Box>
                </FormField>
                <FormField label={t('cacheCleanupInterval')}>
                  <Select size="small" value={settings.cache_cleanup_interval ?? 0} onChange={e => { setSettings({ ...settings, cache_cleanup_interval: e.target.value as number }); markDirty('advanced'); }}>
                    <MenuItem value={0}>{t('cacheCleanupNever')}</MenuItem>
                    <MenuItem value={1}>{t('cacheCleanupDaily')}</MenuItem>
                    <MenuItem value={2}>{t('cacheCleanupWeekly')}</MenuItem>
                    <MenuItem value={3}>{t('cacheCleanupMonthly')}</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('lastCacheCleanup')}>
                  <Typography variant="body2" color="text.secondary">
                    {settings.last_cache_cleanup
                      ? new Date(settings.last_cache_cleanup).toLocaleString()
                      : t('neverCleaned')}
                  </Typography>
                </FormField>
                <FormField label={t('clearCacheNow')}>
                  <Button variant="outlined" color="warning" onClick={handleClearCache} disabled={clearingCache}>
                    {clearingCache ? <CircularProgress size={20} /> : t('clearCacheNow')}
                  </Button>
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-llm" sx={{ ...(highlightedSetting === 'setting-llm' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}) }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('llmSettings')}</Typography>
              </Box>
              <Alert severity="info" sx={{ mb: 2 }}>{t('llmExperimentalAlert')}</Alert>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField id="setting-llm-api-format" label={t('llmApiFormat')} helpText={t('llmApiFormatHelp')}>
                  <Select size="small" value={settings.llm_api_format || ''} onChange={e => { setSettings({ ...settings, llm_api_format: e.target.value || null }); markDirty('advanced'); }}>
                    <MenuItem value="">—</MenuItem>
                    <MenuItem value="openai">OpenAI</MenuItem>
                    <MenuItem value="anthropic">Anthropic</MenuItem>
                  </Select>
                </FormField>
                <FormField id="setting-llm-endpoint" label={t('llmEndpoint')} helpText={t('llmEndpointHelp')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLlmEndpoint')} value={settings.llm_endpoint || ''} onChange={e => { setSettings({ ...settings, llm_endpoint: e.target.value }); markDirty('advanced'); }} />
                </FormField>
                <FormField id="setting-llm-model" label={t('llmModel')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLlmModel')} value={settings.llm_model || ''} onChange={e => { setSettings({ ...settings, llm_model: e.target.value }); markDirty('advanced'); }} />
                </FormField>
                <FormField id="setting-llm-api-key" label={t('llmApiKey')} helpText={t('llmApiKeyHelp')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" fullWidth type="password" placeholder={settings.llm_api_key_set ? t('llmApiKeyPlaceholderConfigured') : t('llmApiKeyPlaceholder')} value={settings.llm_api_key || ''} onChange={e => { setSettings({ ...settings, llm_api_key: e.target.value }); markDirty('advanced'); }} />
                    {settings.llm_api_key_set && (
                      <Button variant="outlined" size="small" color="error" onClick={() => { setSettings({ ...settings, llm_api_key: '' }); markDirty('advanced'); }} startIcon={<DeleteOutline />} sx={{ flexShrink: 0, minWidth: 'max-content' }}>
                        {t('llmApiKeyRemove')}
                      </Button>
                    )}
                  </Box>
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('logLevel')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField label={t('logLevel')} helpText={t('settingsHelpLogLevel')}>
                  <Select size="small" value={settings.log_level || 'info'} onChange={e => { setSettings({ ...settings, log_level: e.target.value }); markDirty('advanced'); }}>
                    <MenuItem value="debug">{t('settingsLogLevelDebug')}</MenuItem>
                    <MenuItem value="info">{t('settingsLogLevelInfo')}</MenuItem>
                    <MenuItem value="warn">{t('settingsLogLevelWarn')}</MenuItem>
                    <MenuItem value="error">{t('settingsLogLevelError')}</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('logFilePath')} helpText={t('settingsHelpLogFilePath')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLogFilePath')} value={settings.log_file_path || ''} onChange={e => { setSettings({ ...settings, log_file_path: e.target.value }); markDirty('advanced'); }} />
                </FormField>
                <FormField label={t('logRotationSize')} helpText={t('settingsHelpLogRotationSize')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} inputProps={{ min: 1, max: 1024 }} value={settings.log_rotation_size_mb ?? 10} onChange={e => { setSettings({ ...settings, log_rotation_size_mb: safeNumber(e.target.value, settings.log_rotation_size_mb ?? 10) }); markDirty('advanced'); }} />
                </FormField>
                <FormField label={t('logRotationCount')} helpText={t('settingsHelpLogRotationCount')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} inputProps={{ min: 1, max: 100 }} value={settings.log_rotation_count ?? 5} onChange={e => { setSettings({ ...settings, log_rotation_count: safeNumber(e.target.value, settings.log_rotation_count ?? 5) }); markDirty('advanced'); }} />
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('webhookUrl')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField label={t('webhookConfigured')} helpText={t('settingsHelpWebhookUrl')}>
                  <TextField size="small" fullWidth placeholder={settings.webhook_configured ? t('settingsPlaceholderWebhookUrlConfigured') : t('settingsPlaceholderWebhookUrl')} value={settings.webhook_url || ''} onChange={e => { setSettings({ ...settings, webhook_url: e.target.value }); markDirty('advanced'); }} />
                </FormField>
                <FormField label={t('webhookPayloadTemplate')} helpText={t('settingsHelpWebhookPayloadTemplate')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderWebhookPayloadTemplate')} value={settings.webhook_payload_template || ''} onChange={e => { setSettings({ ...settings, webhook_payload_template: e.target.value }); markDirty('advanced'); }} />
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('configManagement')}</Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="outlined" onClick={handleExport} disabled={isExporting}>{isExporting ? <CircularProgress size={20} /> : t('exportConfig')}</Button>
                <input type="file" accept=".json" onChange={handleImport} id="import-config-input" style={{ display: 'none' }} />
                <Button variant="outlined" onClick={() => document.getElementById('import-config-input')?.click()} disabled={importPreviewLoading || isImporting}>
                  {(importPreviewLoading || isImporting) ? <CircularProgress size={20} /> : t('importConfig')}
                </Button>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                <Button variant={unsavedChanges ? "outlined" : "contained"} onClick={async () => { if (await handleAdvancedSave()) clearDirty('advanced'); }} disabled={savingLLM}>{savingLLM ? t('saving') : t('save')}</Button>
                <Button variant="outlined" onClick={() => setResetDefaultsOpen(true)}>{t('resetDefaults')}</Button>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-log-retention" sx={{ ...(highlightedSetting === 'setting-log-retention' ? { boxShadow: '0 0 0 2px ' + theme.palette.primary.main, borderRadius: 1 } : {}) }}>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('settingsLogs')}</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="caption" color="text.secondary">{t('tierSaveRequired')}</Typography>
                <Chip size="small" color="warning" variant="outlined" label={t('saveMethodManual')} />
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField label={t('settingsAutoCleanupInterval')}>
                  <Select size="small" value={
                    settings.log_auto_cleanup_interval === 0 ? 'never' :
                    settings.log_auto_cleanup_interval === 86400 ? 'daily' :
                    settings.log_auto_cleanup_interval === 604800 ? 'weekly' :
                    settings.log_auto_cleanup_interval === 2592000 ? 'monthly' : 'daily'
                  } onChange={e => {
                    const val = e.target.value;
                    const secs = val === 'never' ? 0 : val === 'daily' ? 86400 : val === 'weekly' ? 604800 : 2592000;
                    setSettings({ ...settings, log_auto_cleanup_interval: secs });
                    markDirty('advanced');
                  }}>
                    <MenuItem value="never">{t('settingsNever')}</MenuItem>
                    <MenuItem value="daily">{t('settingsDaily')}</MenuItem>
                    <MenuItem value="weekly">{t('settingsWeekly')}</MenuItem>
                    <MenuItem value="monthly">{t('settingsMonthly')}</MenuItem>
                  </Select>
                </FormField>
                <FormField id="setting-log-retention-days" label={t('settingsMaxLogAge')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} value={settings.log_retention_days ?? 30} onChange={e => { setSettings({ ...settings, log_retention_days: safeNumber(e.target.value, settings.log_retention_days ?? 30) }); markDirty('advanced'); }} />
                </FormField>
                <FormField id="setting-log-retention-count" label={t('settingsMaxTaskRecords')}>
                  <TextField size="small" type="number" sx={{ width: t => t.spacing(15) }} value={settings.log_retention_count ?? 1000} onChange={e => { setSettings({ ...settings, log_retention_count: safeNumber(e.target.value, settings.log_retention_count ?? 1000) }); markDirty('advanced'); }} />
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
                  <Button variant={unsavedChanges ? "outlined" : "contained"} onClick={async () => { if (await handleLogSettingsSave()) clearDirty('advanced'); }} disabled={savingLog}>{savingLog ? t('saving') : t('save')}</Button>
                  <Button variant="outlined" size="small" onClick={handleRunCleanupNow} disabled={cleanupLoading}>
                    {cleanupLoading ? <CircularProgress size={20} /> : t('settingsRunCleanupNow')}
                  </Button>
                </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('logPreviewCleanup')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                <FormField label={t('dock')}>
                  <Select size="small" value={logFilter.dock_id || ''} onChange={e => setLogFilter({ ...logFilter, dock_id: e.target.value || undefined })}>
                    <MenuItem value="">{t('logAllDocks')}</MenuItem>
                    {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                  </Select>
                </FormField>
                <FormField label={t('dateFrom')}>
                  <TextField size="small" fullWidth type="date" value={logFilter.start_date || ''} onChange={e => setLogFilter({ ...logFilter, start_date: e.target.value || undefined })} />
                </FormField>
                <FormField label={t('dateTo')}>
                  <TextField size="small" fullWidth type="date" value={logFilter.end_date || ''} onChange={e => setLogFilter({ ...logFilter, end_date: e.target.value || undefined })} />
                </FormField>
                <FormField label={t('status')}>
                  <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                    {['success', 'failed', 'cancelled', 'interrupted'].map(s => (
                      <Box key={s} sx={{ display: 'flex', gap: theme.spacing(0.5), alignItems: 'center' }}>
                        <Switch size="small" checked={logStatusFilter.includes(s)} onChange={e => {
                          if (e.target.checked) setLogStatusFilter([...logStatusFilter, s]);
                          else setLogStatusFilter(logStatusFilter.filter(v => v !== s));
                        }} />
                        <Typography variant="body2">{s === 'success' ? t('statusSuccess') : s === 'failed' ? t('statusFailed') : s === 'cancelled' ? t('statusCancelled') : t('statusInterrupted')}</Typography>
                      </Box>
                    ))}
                  </Box>
                </FormField>
                <FormField label={t('logSource')}>
                  <Select size="small" value={logFilter.source || ''} onChange={e => setLogFilter({ ...logFilter, source: e.target.value || undefined })}>
                    <MenuItem value="">{t('logAllSources')}</MenuItem>
                    <MenuItem value="manual">{t('logSourceManual')}</MenuItem>
                    <MenuItem value="scheduler">{t('logSourceScheduler')}</MenuItem>
                  </Select>
                </FormField>
                <ButtonBar sx={{ mt: 1 }}>
                  <Button variant="outlined" color="warning" disabled={logCleaningUp} onClick={handlePreviewCleanup} startIcon={<VisibilityOutlined />}>{logCleaningUp ? t('loading') : t('logPreviewCleanup')}</Button>
                  <Button variant="contained" color="warning" disabled={logCleaningUp || !logPreviewResult} onClick={handleConfirmCleanup} startIcon={<DeleteSweepOutlined />}>{t('logConfirmCleanup')}</Button>
                </ButtonBar>
                {logPreviewResult !== null && (
                  <Typography variant="caption" color="warning.main">
                    {t('logWouldDelete').replace('{count}', String(logPreviewResult))}
                  </Typography>
                )}
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-lan">
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('lanAccessSectionTitle')}</Typography>
              <LanOwnerPanel onToast={onToast} />
            </Box>

            <Divider sx={{ my: 4 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 2, color: 'error.main' }}>{t('dangerousZone')}</Typography>
              <Alert severity="warning" sx={{ '& .MuiAlert-message': { width: '100%' } }}>
                <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2 }}>
                  <Typography variant="body2" color="text.secondary">{t('factoryResetWarning')}</Typography>
                  <Typography variant="caption" color="text.secondary">{t('factoryResetBackup')}</Typography>
                  <Box>
                    <Button variant="contained" color="error" onClick={() => { setFactoryResetOpen(true); setFactoryResetStep(0); setFactoryResetInput(''); }}>
                      {t('factoryReset')}
                    </Button>
                  </Box>
                </Box>
              </Alert>
            </Box>
          </Box>
            </CardContent>
          </Card>
        </TabPanel>

      {unsavedChanges && (
        <AppBar position="sticky" color="default" sx={{ top: 'auto', bottom: 0, mt: 2 }}>
          <Toolbar variant="dense">
            <Typography variant="body2" sx={{ flexGrow: 1 }}>
              {t('saveAllExcludeWarning')}
            </Typography>
            <Button
              variant="contained"
              onClick={handleSaveAll}
              disabled={savingRef.current}
              startIcon={savingRef.current ? <CircularProgress size={16} /> : null}
            >
              {t('saveAll')}
            </Button>
          </Toolbar>
        </AppBar>
      )}
      </PageContainer>

      <Dialog open={restartStatus !== null} maxWidth="sm" fullWidth>
        <DialogContent sx={{ textAlign: 'center' }}>
          {restartStatus === 'counting' && (
            <>
              <Typography variant="h6" sx={{ mb: 1 }}>
                {t('restartingIn').replace('{seconds}', String(restartCountdown))}
              </Typography>
              <LinearProgress
                variant="determinate"
                value={((restartCountdown ?? 0) / 5) * 100}
                sx={(theme) => ({ mb: 1, mx: 'auto', maxWidth: theme.spacing(25) })}
              />
              <Typography variant="body2" color="text.secondary">
                {t('reconnectHint')}
              </Typography>
            </>
          )}
          {restartStatus === 'polling' && (
            <>
              <CircularProgress sx={{ mb: 1 }} />
              <Typography variant="body2" color="text.secondary">
                {t('reconnectHint')}
              </Typography>
            </>
          )}
          {restartStatus === 'success' && (
            <>
              <CheckCircleOutlined color="success" sx={{ fontSize: 40, mb: 1 }} />
              <Typography variant="h6">{t('restartSuccess')}</Typography>
            </>
          )}
          {restartStatus === 'timeout' && (
            <>
              <ErrorOutlined color="error" sx={{ fontSize: 40, mb: 1 }} />
              <Typography variant="h6" color="error.main" sx={{ mb: 1 }}>{t('restartTimeout')}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                {t('reconnectFailed')}
              </Typography>
              <Button variant="outlined" size="small" onClick={() => { setRestartStatus(null); window.location.reload(); }}>
                {t('retry')}
              </Button>
            </>
          )}
        </DialogContent>
      </Dialog>

      {showDataPathPicker && (
        <FolderPickerModal
          onSelect={(path) => { setSettings({ ...settings, db_path: path }); markDirty('advanced'); setShowDataPathPicker(false); }}
          onClose={() => setShowDataPathPicker(false)}
        />
      )}

      {showCachePathPicker && (
        <FolderPickerModal
          onSelect={(path) => { setSettings({ ...settings, cache_dir_path: path }); markDirty('advanced'); setShowCachePathPicker(false); }}
          onClose={() => setShowCachePathPicker(false)}
        />
      )}

      <Dialog open={importPreview !== null} onClose={() => setImportPreview(null)} maxWidth="md" fullWidth>
        <DialogContent>
          <Typography variant="h6" sx={{ mb: 2 }}>{t('importPreviewTitle')}</Typography>
          {importPreview && Object.keys(importPreview.diff).length === 0 ? (
            <Typography variant="body2" color="text.secondary">{t('importPreviewNoChanges')}</Typography>
          ) : (
            <>
              <Typography variant="body2" sx={{ mb: 1 }}>
                {Object.keys(importPreview?.diff || {}).length} {t('importPreviewChanges')}
              </Typography>
              {(() => {
                const sensitiveKeys = new Set(['llm_api_key', 'webhook_url', 'notif_email_digest']);
                const keyToTab: Record<string, { tab: string; label: string }> = {
                  theme: { tab: 'general', label: t('theme') },
                  language: { tab: 'general', label: t('language') },
                  font_size: { tab: 'general', label: t('fontSize') },
                  auto_start: { tab: 'general', label: t('autoStart') },
                  default_landing_page: { tab: 'general', label: t('settingsDefaultLandingPage') },
                  scheduler_interval_secs: { tab: 'sync', label: t('schedulerInterval') },
                  cache_ttl_days: { tab: 'sync', label: t('cacheTtl') },
                  pause_timeout_hours: { tab: 'sync', label: t('pauseTimeout') },
                  mass_deletion_threshold_percent: { tab: 'sync', label: t('massDeletionThreshold') },
                  git_path: { tab: 'sync', label: t('gitPath') },
                  default_proxy: { tab: 'sync', label: t('defaultProxy') },
                  disk_space_threshold_gb: { tab: 'sync', label: t('diskSpaceThreshold') },
                  max_concurrent_syncs: { tab: 'sync', label: t('settingsMaxConcurrentSyncs') },
                  sync_timeout_minutes: { tab: 'sync', label: t('settingsSyncTimeoutMinutes') },
                  max_retry_attempts: { tab: 'sync', label: t('settingsMaxRetryAttempts') },
                  max_concurrent_release_syncs: { tab: 'sync', label: t('settingsMaxConcurrentReleaseSyncs') },
                  listen_port: { tab: 'advanced', label: t('listenPort') },
                  db_path: { tab: 'advanced', label: t('dataPath') },
                  llm_api_format: { tab: 'advanced', label: t('llmApiFormat') },
                  llm_endpoint: { tab: 'advanced', label: t('llmEndpoint') },
                  llm_model: { tab: 'advanced', label: t('llmModel') },
                  llm_api_key: { tab: 'advanced', label: t('llmApiKey') },
                  log_level: { tab: 'advanced', label: t('logLevel') },
                  log_file_path: { tab: 'advanced', label: t('logFilePath') },
                  log_rotation_size_mb: { tab: 'advanced', label: t('logRotationSize') },
                  log_rotation_count: { tab: 'advanced', label: t('logRotationCount') },
                  log_retention_days: { tab: 'advanced', label: t('settingsMaxLogAge') },
                  log_retention_count: { tab: 'advanced', label: t('settingsMaxTaskRecords') },
                  log_auto_cleanup_interval: { tab: 'advanced', label: t('settingsAutoCleanupInterval') },
                  webhook_url: { tab: 'advanced', label: t('webhookConfigured') },
                  webhook_payload_template: { tab: 'advanced', label: t('webhookPayloadTemplate') },
                  cache_dir_path: { tab: 'advanced', label: t('cacheDirPath') },
                  cache_cleanup_interval: { tab: 'advanced', label: t('cacheCleanupInterval') },
                };
                const tabOrder = ['general', 'sync', 'advanced'];
                const tabLabels: Record<string, string> = {
                  general: t('settingsTabGeneral'),
                  sync: t('settingsTabSync'),
                  advanced: t('settingsTabAdvanced'),
                };
                const diff = (importPreview?.diff ?? {}) as Record<string, { old?: unknown; new?: unknown }>;
                const byTab: Record<string, { key: string; label: string; oldVal: string; newVal: string }[]> = {};
                for (const [key, change] of Object.entries(diff)) {
                  const meta = keyToTab[key] ?? { tab: 'advanced', label: key };
                  const isSensitive = sensitiveKeys.has(key) || key.includes('key') || key.includes('token') || key.includes('secret');
                  const oldVal = isSensitive ? t('importPreviewMasked') : String(change?.old ?? '');
                  const newVal = isSensitive ? t('importPreviewMasked') : String(change?.new ?? '');
                  if (!byTab[meta.tab]) byTab[meta.tab] = [];
                  byTab[meta.tab].push({ key, label: meta.label, oldVal, newVal });
                }
                return (
                  <TableContainer component={Paper} sx={{ maxHeight: 400 }}>
                    {tabOrder.filter(tab => byTab[tab]).map(tab => (
                      <Box key={tab}>
                        <Typography variant="caption" sx={{ px: 2, py: 1, display: 'block', bgcolor: 'action.hover', fontWeight: 600 }}>
                          {t('importPreviewTab')}: {tabLabels[tab]}
                        </Typography>
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              <TableCell>{t('importPreviewSettingName')}</TableCell>
                              <TableCell>{t('importPreviewOldValue')}</TableCell>
                              <TableCell>{t('importPreviewNewValue')}</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {byTab[tab].map(row => (
                              <TableRow key={row.key}>
                                <TableCell sx={{ wordBreak: 'break-word' }}>{row.label}</TableCell>
                                <TableCell sx={{ wordBreak: 'break-word', color: 'text.secondary' }}>{row.oldVal}</TableCell>
                                <TableCell sx={{ wordBreak: 'break-word' }}>{row.newVal}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </Box>
                    ))}
                  </TableContainer>
                );
              })()}
            </>
          )}
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', mt: 2 }}>
            <Button onClick={() => setImportPreview(null)}>{t('importPreviewCancel')}</Button>
            <Button variant="contained" onClick={handleConfirmImport} disabled={importPreview !== null && Object.keys(importPreview.diff).length === 0}>
              {t('importPreviewConfirm')}
            </Button>
          </Box>
        </DialogContent>
      </Dialog>

      <Dialog open={factoryResetOpen} onClose={() => { if (!factoryResetLoading) { setFactoryResetOpen(false); setFactoryResetStep(0); setFactoryResetInput(''); } }} maxWidth="sm" fullWidth>
        <DialogContent>
          <Typography variant="h6" sx={{ mb: 2, color: 'error.main' }}>{t('factoryResetTitle')}</Typography>
          {factoryResetLoading ? (
            <>
              <Stepper activeStep={factoryResetProgress} orientation="vertical" aria-label={t('factoryResetTitle')}>
                <Step completed={factoryResetProgress > 0}>
                  <StepLabel>{t('factoryResetStepBackup')}</StepLabel>
                </Step>
                <Step completed={factoryResetProgress > 1}>
                  <StepLabel>{t('factoryResetStepCredentials')}</StepLabel>
                </Step>
                <Step completed={factoryResetProgress > 2}>
                  <StepLabel>{t('factoryResetStepResetConfig')}</StepLabel>
                </Step>
                <Step completed={factoryResetProgress > 3}>
                  <StepLabel>{t('factoryResetStepClearCache')}</StepLabel>
                </Step>
                <Step completed={factoryResetProgress > 4}>
                  <StepLabel>{t('factoryResetStepRestart')}</StepLabel>
                </Step>
              </Stepper>
              <LinearProgress
                sx={{ mt: 2 }}
                variant="determinate"
                value={factoryResetProgress > 0 ? (factoryResetProgress / 5) * 100 : 0}
                aria-label={t('factoryResetRunning')}
                aria-valuenow={factoryResetProgress}
                aria-valuemax={5}
                aria-valuetext={`${factoryResetProgress} / 5`}
              />
            </>
          ) : factoryResetStep === 0 ? (
            <>
              <Typography variant="body2" sx={{ mb: 2 }}>{t('factoryResetWarning')}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>{t('factoryResetBackup')}</Typography>
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                <Button onClick={() => { setFactoryResetOpen(false); setFactoryResetStep(0); }}>{t('cancel')}</Button>
                <Button variant="contained" color="error" onClick={() => setFactoryResetStep(1)}>{t('confirm')}</Button>
              </Box>
            </>
          ) : (
            <>
              <Typography variant="body2" sx={{ mb: 2 }}>{t('factoryResetTypeReset')}</Typography>
              <TextField
                size="small"
                fullWidth
                value={factoryResetInput}
                onChange={e => setFactoryResetInput(e.target.value)}
                placeholder={t('factoryResetPlaceholder')}
                sx={{ mb: 2 }}
              />
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                <Button onClick={() => { setFactoryResetOpen(false); setFactoryResetStep(0); setFactoryResetInput(''); }}>{t('cancel')}</Button>
                <Button variant="contained" color="error" onClick={handleFactoryReset} disabled={factoryResetInput.toUpperCase() !== 'RESET'}>
                  {t('factoryReset')}
                </Button>
              </Box>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={pendingTab !== null} onClose={() => setPendingTab(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('unsavedChangesTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('unsavedChangesMessage')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingTab(null)}>{t('unsavedChangesStay')}</Button>
          <Button onClick={() => { setPendingTab(null); navigate(`/settings/${pendingTab}`); }}>
            {t('unsavedChangesLeave')}
          </Button>
          <Button variant="contained" onClick={async () => {
            const ok = await handleSaveAll();
            setPendingTab(null);
            if (ok && pendingTab) navigate(`/settings/${pendingTab}`);
          }}>
            {t('unsavedChangesSaveAll')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={importFile !== null} onClose={() => setImportFile(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('configImportConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('configImportConfirmMessage')}</Typography>
          {importFile && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {importFile.name}
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setImportFile(null)}>{t('cancel')}</Button>
          <Button variant="outlined" onClick={handleExport}>{t('configImportExportBackup')}</Button>
          <Button variant="contained" onClick={handleConfirmImport}>{t('configImportProceed')}</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={resetDefaultsOpen} onClose={() => setResetDefaultsOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('resetDefaults')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('resetDefaultsConfirm')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setResetDefaultsOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="warning" onClick={handleResetDefaults}>{t('resetDefaults')}</Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={themeSaveError}
        autoHideDuration={6000}
        onClose={() => setThemeSaveError(false)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity="error"
          onClose={() => setThemeSaveError(false)}
          action={
            <Button color="inherit" size="small" onClick={retryThemeSave}>
              {t('retry')}
            </Button>
          }
        >
          {t('themeSaveFailed')}
        </Alert>
      </Snackbar>
    </ErrorBoundary>
  );
}
