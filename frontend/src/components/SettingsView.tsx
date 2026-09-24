import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { Box, Typography, Select, MenuItem, TextField, Button, Switch, Tabs, Tab, Dialog, DialogContent, DialogTitle, DialogActions, Tooltip, Alert, CircularProgress, Chip, Card, CardContent, Divider, useMediaQuery, LinearProgress, Checkbox, Skeleton } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import TuneOutlined from '@mui/icons-material/TuneOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import type { FontSize } from '../theme/index';
import { api } from '../api';
import type { Settings, Dock, DockEditPreview, LogCleanupFilter, PlatformQuota, Platform } from '../domain';
import { FolderPickerModal } from './FolderPickerModal';
import { DockDeleteConfirmModal } from './DockDeleteConfirmModal';
import { DockEditPreviewModal } from './DockEditPreviewModal';
import { SortableDockList } from './SortableDockList';
import { ErrorBoundary } from './ErrorBoundary';
import { PageHeader } from './shared/PageHeader';
import { FormField } from './shared/FormField';
import { EmptyState } from './shared/EmptyState';
import { detectPathOverlaps } from '../utils/pathOverlap';
import { generateNamingPreview } from '../utils/namingPreview';
import { usePathValidation } from '../hooks/usePathValidation';
import { logger } from '../utils/logger';

type TabName = 'general' | 'sync' | 'docks' | 'advanced';

function TabPanel({ children, value, index }: { children: ReactNode; value: string; index: string }) {
  const hidden = value !== index;
  return (
    <div role="tabpanel" hidden={hidden} id={`tabpanel-${index}`} aria-labelledby={`tab-${index}`}>
      {!hidden && children}
    </div>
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
  const [savingTheme, setSavingTheme] = useState(false);
  const [savingLog, setSavingLog] = useState(false);
  const [restartStatus, setRestartStatus] = useState<null | 'counting' | 'polling' | 'success' | 'timeout'>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedSetting, setHighlightedSetting] = useState<string | null>(null);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);
  const [showDataPathPicker, setShowDataPathPicker] = useState(false);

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

  const [dockName, setDockName] = useState('');
  const [dockPath, setDockPath] = useState('');
  const [dockStrategy, setDockStrategy] = useState('{owner}/{repo}/{type}');
  const [dockGroupName, setDockGroupName] = useState('');
  const [editingDockId, setEditingDockId] = useState<string | null>(null);
  const [showDockForm, setShowDockForm] = useState(false);
  const { status: pathStatus } = usePathValidation(dockPath);
  const [namingWarnings, setNamingWarnings] = useState<string[]>([]);
  const [confirmNonEmpty, setConfirmNonEmpty] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [unsavedChanges, setUnsavedChanges] = useState(false);
  const [pendingTab, setPendingTab] = useState<string | null>(null);
  const initialEditRef = useRef<{ name: string; path: string; strategy: string; groupName: string } | null>(null);
  const [schedulerInterval, setSchedulerInterval] = useState<number>(60);

  const [customColors, setCustomColors] = useState({ primary: '#1976d2', secondary: '#dc004e', background: '#ffffff' });
  const hasInvalidHex = !isValidHex(customColors.primary) || !isValidHex(customColors.secondary) || !isValidHex(customColors.background);
  const [performanceSettings, setPerformanceSettings] = useState({ maxConcurrentSyncs: 2, syncTimeoutMinutes: 10, maxRetryAttempts: 3 });
  const [cleanupLoading, setCleanupLoading] = useState(false);

  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const focusedFieldRef = useRef<{ element: HTMLInputElement | HTMLTextAreaElement; value: string } | null>(null);
  const isDialogOpenRef = useRef(false);
  const saveHandlerRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
      if (restartTimerRef.current) clearInterval(restartTimerRef.current);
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
  const [, setFactoryResetBackup] = useState<string | null>(null);
  const [resetDefaultsOpen, setResetDefaultsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const KNOWN_VARS = ['owner', 'repo', 'branch', 'type', 'host'];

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
      { key: 'scheduler_interval', label: t('schedulerInterval'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'cache_ttl_days', label: t('cacheTtl'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'pause_timeout_hours', label: t('pauseTimeout'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'git_path', label: t('gitPath'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'default_proxy', label: t('defaultProxy'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'disk_space_threshold', label: t('diskSpaceThreshold'), tab: 'sync', elementId: 'setting-scheduler-interval' },
      { key: 'max_concurrent_syncs', label: t('settingsMaxConcurrentSyncs'), tab: 'sync', elementId: 'setting-performance' },
      { key: 'sync_timeout_minutes', label: t('settingsSyncTimeoutMinutes'), tab: 'sync', elementId: 'setting-performance' },
      { key: 'max_retry_attempts', label: t('settingsMaxRetryAttempts'), tab: 'sync', elementId: 'setting-performance' },
      { key: 'listen_port', label: t('listenPort'), tab: 'advanced', elementId: 'setting-listen-port' },
      { key: 'db_path', label: t('dataPath'), tab: 'advanced', elementId: 'setting-db-path' },
      { key: 'llm_api_format', label: t('llmApiFormat'), tab: 'advanced', elementId: 'setting-llm' },
      { key: 'llm_endpoint', label: t('llmEndpoint'), tab: 'advanced', elementId: 'setting-llm' },
      { key: 'llm_model', label: t('llmModel'), tab: 'advanced', elementId: 'setting-llm' },
      { key: 'llm_api_key', label: t('llmApiKey'), tab: 'advanced', elementId: 'setting-llm' },
      { key: 'log_retention_days', label: t('settingsMaxLogAge'), tab: 'advanced', elementId: 'setting-log-retention' },
      { key: 'log_retention_count', label: t('settingsMaxTaskRecords'), tab: 'advanced', elementId: 'setting-log-retention' },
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
    if (s.custom_primary_color || s.custom_secondary_color || s.custom_background_color) {
      setCustomColors({
        primary: s.custom_primary_color || '#1976d2',
        secondary: s.custom_secondary_color || '#dc004e',
        background: s.custom_background_color || '#ffffff',
      });
    }
    if (s.max_concurrent_syncs || s.sync_timeout_minutes || s.max_retry_attempts) {
      setPerformanceSettings({
        maxConcurrentSyncs: s.max_concurrent_syncs ?? 2,
        syncTimeoutMinutes: s.sync_timeout_minutes ?? 10,
        maxRetryAttempts: s.max_retry_attempts ?? 3,
      });
    }
  };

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
    if (!dockStrategy) { setNamingWarnings([]); return; }
    const warnings: string[] = [];
    const matches = dockStrategy.match(/\{(\w+)\}/g) || [];
    const unknown = matches.map(m => m.slice(1, -1)).filter(v => !KNOWN_VARS.includes(v)).filter((v, i, arr) => arr.indexOf(v) === i);
    warnings.push(...unknown);
    if (/[\\]/.test(dockStrategy)) warnings.push('separator');
    if (dockStrategy.length > 200) warnings.push('too_long');
    setNamingWarnings(warnings);
  }, [dockStrategy]);

  useEffect(() => {
    if (!editingDockId) { setUnsavedChanges(false); return; }
    const initial = initialEditRef.current;
    if (!initial) return;
    const dirty = dockName !== initial.name || dockPath !== initial.path || dockStrategy !== initial.strategy || dockGroupName !== initial.groupName;
    setUnsavedChanges(dirty);
  }, [editingDockId, dockName, dockPath, dockStrategy, dockGroupName]);

  useEffect(() => {
    if (!unsavedChanges) return;
    const handler = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [unsavedChanges]);

  const namingPreview = (() => {
    if (!dockStrategy) return '';
    return generateNamingPreview(dockStrategy, dockPath || undefined);
  })();

  const editingDock = editingDockId ? docks.find(d => d.id === editingDockId) : undefined;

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
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          }).catch((e: unknown) => {
            logger.warn('settings: restart request failed, polling for reconnect:', e);
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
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
      await startRestartFlow(newPort);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setSettings({ ...settings, auto_start: !newValue });
    }
  };

  const handleDataPathSaveAndRestart = async () => {
    if (!settings) return;
    setSavingDataPath(true);
    try {
      await api.updateSettings({ db_path: settings.db_path });
      await startRestartFlow();
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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

  const handleProgramSave = async () => {
    if (!settings) return;
    if (schedulerInterval < 60) {
      onToast({ message: t('syncIntervalWarning'), type: 'warning' });
      return;
    }
    setSavingSync(true);
    try {
      await api.updateSettings({
        default_proxy: settings.default_proxy,
        cache_ttl_days: settings.cache_ttl_days,
        pause_timeout_hours: settings.pause_timeout_hours,
        git_path: settings.git_path,
        scheduled_checksum_action: settings.scheduled_checksum_action,
        disk_space_threshold_gb: settings.disk_space_threshold_gb,
        scheduler_interval_secs: schedulerInterval,
      });
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSavingSync(false);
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setLogCleaningUp(false);
  };

  const handleLogSettingsSave = async () => {
    if (!settings) return;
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
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSavingLog(false);
  };

  const handleAdvancedSave = async () => {
    if (!settings) return;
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
      } as Partial<Settings>);
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSavingLLM(false);
  };

  const handleThemeColorSave = async () => {
    if (!settings) return;
    setSavingTheme(true);
    try {
      await api.updateSettings({
        custom_primary_color: customColors.primary,
        custom_secondary_color: customColors.secondary,
        custom_background_color: customColors.background,
      });
      setSettings({
        ...settings,
        custom_primary_color: customColors.primary,
        custom_secondary_color: customColors.secondary,
        custom_background_color: customColors.background,
      });
      setCtxCustomColors(customColors);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSavingTheme(false);
  };

  const handleThemeColorReset = async () => {
    const defaults = { primary: '#1976d2', secondary: '#dc004e', background: '#ffffff' };
    setCustomColors(defaults);
    try {
      await api.updateSettings({
        custom_primary_color: defaults.primary,
        custom_secondary_color: defaults.secondary,
        custom_background_color: defaults.background,
      });
      if (settings) {
        setSettings({
          ...settings,
          custom_primary_color: defaults.primary,
          custom_secondary_color: defaults.secondary,
          custom_background_color: defaults.background,
        });
      }
      setCtxCustomColors(defaults);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const handleRunCleanupNow = async () => {
    setCleanupLoading(true);
    try {
      const res = await api.cleanupLogs();
      onToast({ message: t('logCleanedUp').replace('{count}', String(res.deleted ?? 0)), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setCleanupLoading(false);
  };

  const handlePerformanceSave = async () => {
    setSavingPerformance(true);
    try {
      await api.updateSettings({
        max_concurrent_syncs: performanceSettings.maxConcurrentSyncs,
        sync_timeout_minutes: performanceSettings.syncTimeoutMinutes,
        max_retry_attempts: performanceSettings.maxRetryAttempts,
      });
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSavingPerformance(false);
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
      onToast({ message: `${err instanceof Error ? err.message : String(err)}`, type: 'error' });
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
    } catch (err) {
      onToast({ message: `${err instanceof Error ? err.message : String(err)}`, type: 'error' });
    }
    setImportPreview(null);
  };

  const handleFactoryReset = async () => {
    setFactoryResetLoading(true);
    try {
      const res = await api.factoryReset();
      setFactoryResetBackup(res.backup_path);
      onToast({ message: `${t('factoryResetBackup')}: ${res.backup_path}`, type: 'success' });
      setFactoryResetOpen(false);
      setFactoryResetStep(0);
      setFactoryResetInput('');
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
    } catch (err) {
      onToast({ message: `${err instanceof Error ? err.message : String(err)}`, type: 'error' });
    }
    setFactoryResetLoading(false);
  };

  const handleResetDefaults = async () => {
    if (!settings) return;
    const defaults: Partial<Settings> = {
      cache_ttl_days: 7,
      pause_timeout_hours: 24,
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
    };
    try {
      await api.updateSettings(defaults);
      await refresh();
      const updated = await api.getSettings();
      applySettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setResetDefaultsOpen(false);
  };

  const doCreateDock = async () => {
    setCreating(true);
    try {
      const created = await api.createDock(dockName, dockPath, dockStrategy);
      if (dockGroupName && created.id) {
        await api.updateDock(created.id, { group_name: dockGroupName });
      }
      await refresh();
      onToast({ message: t('dockCreated'), type: 'success' });
      setDockName('');
      setDockPath('');
      setDockStrategy('{owner}/{repo}/{type}');
      setDockGroupName('');
      setShowDockForm(false);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setCreating(false);
    }
  };

  const handleCreateDock = async () => {
    if (editingDockId) {
      if (editingDock) {
        const rootChanged = dockPath !== editingDock.root_path;
        const namingChanged = dockStrategy !== editingDock.naming_strategy;
        if (rootChanged || namingChanged) {
          setPreviewLoading(true);
          try {
            const preview = await api.dockEditPreview(editingDockId, dockPath, dockStrategy);
            setEditPreview(preview);
          } catch (e) {
            onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
          }
          setPreviewLoading(false);
          return;
        }
      }
      try {
        await api.updateDock(editingDockId, { name: dockName, root_path: dockPath, naming_strategy: dockStrategy, group_name: dockGroupName || null });
        await refresh();
        setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); setDockGroupName(''); setEditingDockId(null);
        setShowDockForm(false);
        onToast({ message: t('dockUpdated'), type: 'success' });
      } catch (e) {
        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      }
    } else {
      if (pathStatus === 'non_empty') {
        setConfirmNonEmpty(dockPath);
        return;
      }
      await doCreateDock();
    }
  };

  const handleEditPreviewDone = () => {
    setEditPreview(null);
    setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); setDockGroupName(''); setEditingDockId(null);
    setShowDockForm(false);
    refresh();
    onToast({ message: t('dockUpdated'), type: 'success' });
  };

  const handleEditDock = (dock: Dock) => {
    setEditingDockId(dock.id);
    setDockName(dock.name);
    setDockPath(dock.root_path);
    setDockStrategy(dock.naming_strategy);
    setDockGroupName(dock.group_name || '');
    initialEditRef.current = { name: dock.name, path: dock.root_path, strategy: dock.naming_strategy, groupName: dock.group_name || '' };
    setShowDockForm(true);
  };

  const [deleteDockId, setDeleteDockId] = useState<string | null>(null);
  const [editPreview, setEditPreview] = useState<DockEditPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const handleDeleteDock = async (deleteFiles: boolean) => {
    if (!deleteDockId) return;
    try {
      await api.deleteDock(deleteDockId, deleteFiles);
      setDeleteDockId(null);
      await refresh();
      onToast({ message: t('dockDeleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setDeleteDockId(null);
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const handleDeleteToken = async (platform: string) => {
    try {
      await api.deletePlatformToken(platform);
      setTokenStatuses({ ...tokenStatuses, [platform]: false });
      onToast({ message: t('platformTokenDeleted'), type: 'success' });
      fetchPlatformsAndQuotas();
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const validateToken = async (platform: string) => {
    const token = tokenInputs[platform];
    if (token && token.trim()) {
      try {
        await api.setPlatformToken(platform, token);
        setTokenInputs(prev => ({ ...prev, [platform]: '' }));
        setTokenStatuses(prev => ({ ...prev, [platform]: true }));
      } catch (e) {
        logger.error('settings: token save during validation failed:', e);
        setTokenValidationMessage(prev => ({ ...prev, [platform]: t('tokenInvalid') }));
        return;
      }
    }
    setTokenValidating(prev => ({ ...prev, [platform]: true }));
    setTokenValidationMessage(prev => ({ ...prev, [platform]: '' }));
    try {
      await api.getPlatformQuota(platform);
      setTokenValidationMessage(prev => ({ ...prev, [platform]: t('tokenValid') }));
      setTokenStatuses(prev => ({ ...prev, [platform]: true }));
      fetchPlatformsAndQuotas();
    } catch (e) {
      logger.error('settings: token validation failed:', e);
      setTokenValidationMessage(prev => ({ ...prev, [platform]: t('tokenInvalid') }));
      setTokenStatuses(prev => ({ ...prev, [platform]: false }));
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSelectedPlatforms(new Set());
  };

  useEffect(() => {
    isDialogOpenRef.current = !!(restartStatus || showFolderPicker || showDataPathPicker || deleteDockId || editPreview || confirmNonEmpty || importPreview || factoryResetOpen || pendingTab || importPreviewLoading || resetDefaultsOpen);
    saveHandlerRef.current = currentTab === 'sync' ? handleProgramSave : currentTab === 'advanced' ? handleAdvancedSave : null;
  });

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
      <Box sx={{ px: 3, pt: 2 }}>
        <PageHeader title={t('navSettings')} />
      </Box>

      <Box sx={{ px: 3, pb: 1 }}>
        <TextField
          size="small"
          placeholder={t('searchSettings')}
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          sx={{ width: '100%', maxWidth: 400 }}
        />
        {searchQuery.trim() && searchResults.length > 0 && (
          <Box sx={{ mt: 1, p: 1, bgcolor: 'background.paper', border: 1, borderColor: 'divider', borderRadius: 1, maxWidth: 400 }}>
            {searchResults.map(r => (
              <Box
                key={r.key}
                role="button"
                tabIndex={0}
                onClick={() => handleSearchClick(r.tab, r.elementId)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleSearchClick(r.tab, r.elementId); } }}
                sx={{ py: 0.5, px: 1, cursor: 'pointer', borderRadius: 0.5, '&:hover': { bgcolor: 'action.hover' }, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', bgcolor: 'action.hover' } }}
              >
                <Typography variant="body2">{r.label}</Typography>
              </Box>
            ))}
          </Box>
        )}
        {searchQuery.trim() && searchResults.length === 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
            {t('noResultsFound')}
          </Typography>
        )}
      </Box>

      <Box sx={{ px: 3, borderBottom: 1, borderColor: 'divider', overflowX: 'auto' }}>
        <Tabs value={currentTab} onChange={(_, v: string) => {
          if (unsavedChanges && v !== currentTab) {
            setPendingTab(v);
          } else {
            navigate(`/settings/${v}`);
          }
        }}>
          <Tab value="general" label={t('settingsTabGeneral')} icon={<TuneOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="docks" label={t('settingsTabDocks')} icon={<FolderOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="sync" label={t('settingsTabSync')} icon={<SyncOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
          <Tab value="advanced" label={t('settingsTabAdvanced')} icon={<SettingsOutlined sx={{ fontSize: 20 }} />} iconPosition="start" />
        </Tabs>
      </Box>

      <Box sx={{ p: 3, maxWidth: 800, mx: 'auto' }}>
        <TabPanel value={currentTab} index="general">
          <Card>
            <CardContent>
          <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
            <Box id="setting-theme" sx={highlightedSetting === 'setting-theme' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
            <FormField label={t('theme')}>
              <Select size="small" value={settings.theme || ''} onChange={e => handleInstantSave('theme', e.target.value || null)}>
                <MenuItem value="">{t('themeSystem')}</MenuItem>
                <MenuItem value="light">{t('themeLight')}</MenuItem>
                <MenuItem value="dark">{t('themeDark')}</MenuItem>
                <MenuItem value="custom">{t('customTheme')}</MenuItem>
              </Select>
            </FormField>
          </Box>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 600, pl: 2, borderLeft: 1, borderColor: 'divider', opacity: settings.theme === 'custom' ? 1 : 0.5 }}>
              <Typography variant="subtitle2" color="text.secondary">{t('settingsThemeEditor')}</Typography>
              <FormField label={t('settingsPrimaryColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <input type="color" value={customColors.primary} onChange={e => setCustomColors({ ...customColors, primary: e.target.value })} disabled={settings.theme !== 'custom'} style={{ width: 40, height: 40, border: 'none', cursor: 'pointer', padding: 0, background: 'none' }} />
                  <TextField size="small" value={customColors.primary} onChange={e => setCustomColors({ ...customColors, primary: e.target.value })} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.primary)} helperText={!isValidHex(customColors.primary) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <FormField label={t('settingsSecondaryColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <input type="color" value={customColors.secondary} onChange={e => setCustomColors({ ...customColors, secondary: e.target.value })} disabled={settings.theme !== 'custom'} style={{ width: 40, height: 40, border: 'none', cursor: 'pointer', padding: 0, background: 'none' }} />
                  <TextField size="small" value={customColors.secondary} onChange={e => setCustomColors({ ...customColors, secondary: e.target.value })} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.secondary)} helperText={!isValidHex(customColors.secondary) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <FormField label={t('settingsBackgroundColor')}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <input type="color" value={customColors.background} onChange={e => setCustomColors({ ...customColors, background: e.target.value })} disabled={settings.theme !== 'custom'} style={{ width: 40, height: 40, border: 'none', cursor: 'pointer', padding: 0, background: 'none' }} />
                  <TextField size="small" value={customColors.background} onChange={e => setCustomColors({ ...customColors, background: e.target.value })} disabled={settings.theme !== 'custom'} error={!isValidHex(customColors.background)} helperText={!isValidHex(customColors.background) ? t('invalidHexFormat') : ''} />
                </Box>
              </FormField>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="contained" onClick={handleThemeColorSave} disabled={savingTheme || settings.theme !== 'custom' || hasInvalidHex}>{savingTheme ? t('saving') : t('save')}</Button>
                <Button variant="outlined" onClick={handleThemeColorReset} disabled={settings.theme !== 'custom'}>{t('settingsResetToDefault')}</Button>
              </Box>
            </Box>
            <Divider sx={{ my: 2 }} />
            <Box id="setting-language" sx={highlightedSetting === 'setting-language' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
            <FormField label={t('language')}>
              <Select size="small" value={settings.language || 'en'} onChange={e => handleInstantSave('language', e.target.value)}>
                <MenuItem value="en">{t('english')}</MenuItem>
                <MenuItem value="zh">{t('chinese')}</MenuItem>
              </Select>
            </FormField>
          </Box>
          <Box id="setting-font-size" sx={highlightedSetting === 'setting-font-size' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
            <FormField label={t('fontSize')}>
              <Select size="small" value={fontSize} onChange={e => handleInstantSave('font_size', e.target.value)}>
                <MenuItem value="small">{t('fontSizeSmall')}</MenuItem>
                <MenuItem value="base">{t('fontSizeMedium')}</MenuItem>
                <MenuItem value="large">{t('fontSizeLarge')}</MenuItem>
              </Select>
            </FormField>
            <FormField label={t('useDockBar')}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Switch
                  checked={useDockBar}
                  onChange={(_, checked) => setUseDockBar(checked)}
                  size="small"
                />
                <Typography variant="caption" color="text.secondary">
                  {useDockBar ? t('useDockBar') : t('useSidebar')}
                </Typography>
              </Box>
            </FormField>
          </Box>
            <Divider sx={{ my: 2 }} />
            <FormField label={t('settingsDefaultLandingPage')}>
              <Select size="small" value={settings.default_landing_page || 'dashboard'} onChange={e => handleInstantSave('default_landing_page', e.target.value)}>
                <MenuItem value="dashboard">{t('navDashboard')}</MenuItem>
                <MenuItem value="repositories">{t('navRepositories')}</MenuItem>
                <MenuItem value="tasks">{t('navTasks')}</MenuItem>
                <MenuItem value="settings">{t('navSettings')}</MenuItem>
              </Select>
            </FormField>
            <Box id="setting-auto-start" sx={highlightedSetting === 'setting-auto-start' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Switch checked={settings.auto_start} onChange={handleAutoStartToggle} disabled={isLinuxServer} size="small" />
              <Typography variant="body2">{t('autoStart')}</Typography>
              {isLinuxServer && (
                <Typography variant="caption" color="text.secondary">{t('platformNotSupported')}</Typography>
              )}
            </Box>
          </Box>
          </Box>
            </CardContent>
          </Card>
        </TabPanel>

        <TabPanel value={currentTab} index="sync">
          <Card>
            <CardContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 800 }}>
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('apiQuota')}</Typography>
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
                            <Button size="small" variant="outlined" onClick={() => validateToken(p.platform)} disabled={!!tokenValidating[p.platform]}>
                              {tokenValidating[p.platform] ? <CircularProgress size={18} /> : t('validateToken')}
                            </Button>
                          </Box>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                            <Button size="small" variant="contained" onClick={() => handleSaveToken(p.platform)} disabled={!tokenInputs[p.platform]}>{t('save')}</Button>
                            {tokenStatuses[p.platform] && (
                              <Button size="small" variant="contained" color="error" onClick={() => handleDeleteToken(p.platform)}>{t('delete')}</Button>
                            )}
                            {tokenValidationMessage[p.platform] && (
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                                {tokenStatuses[p.platform] ? <CheckCircleIcon color="success" fontSize="small" /> : <ErrorIcon color="error" fontSize="small" />}
                                <Typography variant="caption" color={tokenStatuses[p.platform] ? 'success.main' : 'error.main'}>
                                  {tokenValidationMessage[p.platform]}
                                </Typography>
                              </Box>
                            )}
                          </Box>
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
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierSaveRequired')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <Box id="setting-scheduler-interval" sx={highlightedSetting === 'setting-scheduler-interval' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
                <FormField label={t('schedulerInterval')} helpText={t('schedulerIntervalHint')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField
                      size="small"
                      type="number"
                      inputProps={{ min: 60 }}
                      sx={{ width: '120px' }}
                      value={schedulerInterval}
                      onChange={e => setSchedulerInterval(safeNumber(e.target.value, 60))}
                      onBlur={() => {
                        if (schedulerInterval < 60) {
                          onToast({ message: t('syncIntervalWarning'), type: 'warning' });
                          setSchedulerInterval(60);
                        }
                      }}
                    />
                  </Box>
                </FormField>
              </Box>
                <FormField label={t('cacheTtl')} helpText={t('settingsHelpCacheTtlDays')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} value={settings.cache_ttl_days} onChange={e => setSettings({ ...settings, cache_ttl_days: safeNumber(e.target.value, settings.cache_ttl_days) })} />
                </FormField>
                <FormField label={t('pauseTimeout')} helpText={t('settingsHelpPauseTimeoutHours')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} value={settings.pause_timeout_hours} onChange={e => setSettings({ ...settings, pause_timeout_hours: safeNumber(e.target.value, settings.pause_timeout_hours) })} />
                </FormField>
                <FormField label={t('gitPath')} helpText={t('gitPathHint')}>
                  <TextField size="small" fullWidth placeholder={t('gitPathHint')} value={settings.git_path || ''} onChange={e => setSettings({ ...settings, git_path: e.target.value })} />
                </FormField>
                <FormField label={t('defaultProxy')} helpText={t('settingsHelpDefaultProxy')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderDefaultProxy')} value={settings.default_proxy || ''} onChange={e => setSettings({ ...settings, default_proxy: e.target.value })} />
                </FormField>
                <FormField label={t('scheduledChecksumAction')} helpText={t('scheduledChecksumActionHint')}>
                  <Select size="small" value={settings.scheduled_checksum_action || 'skip_mismatched'} onChange={e => setSettings({ ...settings, scheduled_checksum_action: e.target.value })}>
                    <MenuItem value="skip_mismatched">{t('skipMismatched')}</MenuItem>
                    <MenuItem value="overwrite">{t('overwriteFiles')}</MenuItem>
                    <MenuItem value="keep_existing">{t('keepExisting')}</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('diskSpaceThreshold')} helpText={t('diskSpaceThresholdHint')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} inputProps={{ min: 1 }} value={settings.disk_space_threshold_gb ?? 1} onChange={e => setSettings({ ...settings, disk_space_threshold_gb: safeNumber(e.target.value, settings.disk_space_threshold_gb ?? 1) })} />
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button variant="contained" onClick={handleProgramSave} disabled={savingSync}>{savingSync ? t('saving') : t('save')}</Button>
                  <Button variant="outlined" onClick={() => setResetDefaultsOpen(true)}>{t('resetDefaults')}</Button>
                </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-performance" sx={{ ...(highlightedSetting === 'setting-performance' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}) }}>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('settingsPerformanceTuning')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <FormField label={t('settingsMaxConcurrentSyncs')}>
                  <Select size="small" value={performanceSettings.maxConcurrentSyncs} onChange={e => setPerformanceSettings({ ...performanceSettings, maxConcurrentSyncs: safeNumber(e.target.value, performanceSettings.maxConcurrentSyncs) })}>
                    <MenuItem value={1}>1</MenuItem>
                    <MenuItem value={2}>2</MenuItem>
                    <MenuItem value={4}>4</MenuItem>
                    <MenuItem value={8}>8</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('settingsSyncTimeoutMinutes')}>
                  <Select size="small" value={performanceSettings.syncTimeoutMinutes} onChange={e => setPerformanceSettings({ ...performanceSettings, syncTimeoutMinutes: safeNumber(e.target.value, performanceSettings.syncTimeoutMinutes) })}>
                    <MenuItem value={5}>5</MenuItem>
                    <MenuItem value={10}>10</MenuItem>
                    <MenuItem value={30}>30</MenuItem>
                    <MenuItem value={60}>60</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('settingsMaxRetryAttempts')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} value={performanceSettings.maxRetryAttempts} onChange={e => setPerformanceSettings({ ...performanceSettings, maxRetryAttempts: safeNumber(e.target.value, performanceSettings.maxRetryAttempts) })} />
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button variant="contained" onClick={handlePerformanceSave} disabled={savingPerformance}>{savingPerformance ? t('saving') : t('save')}</Button>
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
            <SortableDockList
              docks={docks}
              onEdit={(dock) => handleEditDock(dock)}
              onDelete={(id) => setDeleteDockId(id)}
              onToggleScheduler={async (dock) => {
                try {
                  await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
                  await refresh();
                  onToast({ message: t('dockSchedulerUpdated'), type: 'success' });
                } catch (e) {
                  onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
                  await refresh();
                }
              }}
              onCopy={(dock) => {
                const config = JSON.stringify({ name: dock.name, path: dock.root_path, strategy: dock.naming_strategy }, null, 2);
                const fallbackCopy = (text: string) => {
                  const textarea = document.createElement('textarea');
                  textarea.value = text;
                  textarea.style.position = 'fixed';
                  textarea.style.opacity = '0';
                  document.body.appendChild(textarea);
                  textarea.select();
                  try { document.execCommand('copy'); } catch { /* noop */ }
                  document.body.removeChild(textarea);
                };
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(config).then(() => {
                    onToast({ message: t('copiedToClipboard'), type: 'success' });
                  }).catch(() => {
                    try { fallbackCopy(config); onToast({ message: t('copiedToClipboard'), type: 'success' }); } catch { onToast({ message: t('copyFailed'), type: 'error' }); }
                  });
                } else {
                  try { fallbackCopy(config); onToast({ message: t('copiedToClipboard'), type: 'success' }); } catch { onToast({ message: t('copyFailed'), type: 'error' }); }
                }
              }}
              pathOverlaps={pathOverlaps}
              t={t as (key: string) => string}
              onToast={onToast}
              refresh={refresh}
            />
            {docks.length === 0 && (
              <EmptyState
                title={t('noDocks')}
                description={t('noDocksHint')}
              />
            )}

            <Box sx={{ mt: 3 }}>
              {!showDockForm && (
                <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setShowDockForm(true)}>
                  {t('addDock')}
                </Button>
              )}
              {showDockForm && (
                <Card sx={{ bgcolor: 'action.hover' }}>
                  <CardContent>
                    <Typography variant="h5" sx={{ mb: 2 }}>
                      {editingDockId ? t('editDock') : t('addDock')}
                    </Typography>
                    <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                      <FormField label={t('dockName')}>
                        <TextField size="small" fullWidth value={dockName} onChange={e => setDockName(e.target.value)} disabled={previewLoading} />
                      </FormField>
                      <FormField label={t('rootPath')}>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                          <TextField size="small" fullWidth value={dockPath} onChange={e => setDockPath(e.target.value)} disabled={previewLoading} />
                          <Button variant="outlined" onClick={() => setShowFolderPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />}>{t('browse')}</Button>
                        </Box>
                        {pathStatus === 'validating' && <Typography variant="caption" color="text.secondary">{t('pathValidating')}</Typography>}
                        {pathStatus === 'valid' && <Typography variant="caption" color="success.main">{t('pathAccessible')}</Typography>}
                        {pathStatus === 'invalid' && <Typography variant="caption" color="error.main">{t('pathInvalid')}</Typography>}
                        {pathStatus === 'drive_not_exist' && <Typography variant="caption" color="error.main">{t('pathDriveNotExist')}</Typography>}
                        {pathStatus === 'non_empty' && <Typography variant="caption" color="warning.main">{t('directoryNotEmpty')}</Typography>}
                      </FormField>
                      <FormField label={t('namingStrategy')} helpText={t('namingStrategyHint')}>
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                          <TextField size="small" fullWidth value={dockStrategy} onChange={e => setDockStrategy(e.target.value)} placeholder={t('settingsPlaceholderNamingStrategy')} disabled={previewLoading} />
                          {namingWarnings.length > 0 && namingWarnings.map(v => {
                            if (v === 'separator') return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategySeparator')}</Typography>;
                            if (v === 'too_long') return <Typography key={v} variant="caption" color="error.main">{t('namingStrategyTooLong')}</Typography>;
                            return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</Typography>;
                          })}
                          {namingPreview && (
                            <Box sx={{ mt: 0.25 }}>
                              <Typography variant="caption" sx={{ opacity: 0.7 }}>{t('namingPathPreview')}: </Typography>
                              <Box component="code" sx={{ fontFamily: 'monospace', bgcolor: 'action.hover', px: theme.spacing(0.5), py: theme.spacing(0.5), borderRadius: 0.5, fontSize: '0.875rem' }}>{namingPreview}</Box>
                              <Typography variant="caption" sx={{ opacity: 0.5, ml: 0.5 }}>({t('namingPreviewExample')})</Typography>
                            </Box>
                          )}
                        </Box>
                      </FormField>
                      <FormField label={t('dockGroupName')} helpText={t('dockGroupNameHint')}>
                        <TextField size="small" fullWidth value={dockGroupName} onChange={e => setDockGroupName(e.target.value)} disabled={previewLoading} />
                      </FormField>
                      <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                        <Button variant="outlined" onClick={() => { setEditingDockId(null); setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); setDockGroupName(''); setUnsavedChanges(false); initialEditRef.current = null; setShowDockForm(false); }}>{t('cancel')}</Button>
                        <Button variant="contained" onClick={handleCreateDock} disabled={!dockName || !dockPath || creating || previewLoading || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating' || namingWarnings.some(w => w !== 'separator' && w !== 'too_long')}>
                          {creating ? <CircularProgress size={20} color="inherit" /> : previewLoading ? <CircularProgress size={20} color="inherit" /> : editingDockId ? (dockPath !== editingDock?.root_path || dockStrategy !== editingDock?.naming_strategy ? t('previewChanges') : t('save')) : t('create')}
                        </Button>
                      </Box>
                    </Box>
                  </CardContent>
                </Card>
              )}
            </Box>
            </CardContent>
          </Card>
        </TabPanel>

        <TabPanel value={currentTab} index="advanced">
          <Card>
            <CardContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, maxWidth: 800 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Switch checked={schedulerStatus?.enabled ?? false} size="small" onChange={async (e) => {
                if (!schedulerStatus) return;
                const nextEnabled = e.target.checked;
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

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierRestartRequired')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <Box id="setting-listen-port" sx={highlightedSetting === 'setting-listen-port' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
                <FormField label={t('listenPort')} helpText={t('settingsHelpListenPort')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" type="number" inputProps={{ min: 1, max: 65535 }} sx={{ width: '120px' }} value={settings.listen_port ?? 8427} onChange={e => { const port = safeNumber(e.target.value, settings.listen_port ?? 8427); setSettings({ ...settings, listen_port: port >= 1 && port <= 65535 ? port : settings.listen_port ?? 8427 }); }} />
                    <Button variant="contained" onClick={handlePortSaveAndRestart} disabled={savingPort || restartCountdown !== null}>{savingPort ? t('saving') : t('saveAndRestart')}</Button>
                  </Box>
                </FormField>
              </Box>
                <Box id="setting-db-path" sx={highlightedSetting === 'setting-db-path' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}}>
                <FormField label={t('dataPath')} helpText={t('settingsHelpDbPath')}>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" fullWidth value={settings.db_path || ''} onChange={e => setSettings({ ...settings, db_path: e.target.value })} placeholder={t('dataPathPlaceholder')} />
                    <Button variant="outlined" onClick={() => setShowDataPathPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />}>{t('browse')}</Button>
                    <Button variant="contained" onClick={handleDataPathSaveAndRestart} disabled={savingDataPath || restartCountdown !== null}>{savingDataPath ? t('saving') : t('saveAndRestart')}</Button>
                  </Box>
                </FormField>
              </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-llm" sx={{ opacity: 0.5, ...(highlightedSetting === 'setting-llm' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}) }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Typography variant="h5" sx={{ color: 'text.secondary' }}>{t('llmSettings')}</Typography>
                <Tooltip title={t('plannedTooltip')}><Chip color="warning" label={t('planned')} size="small" /></Tooltip>
              </Box>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <FormField label={t('llmApiFormat')} helpText={t('llmApiFormatHelp')}>
                  <Select size="small" value={settings.llm_api_format || ''} onChange={e => setSettings({ ...settings, llm_api_format: e.target.value || null })} disabled>
                    <MenuItem value="">—</MenuItem>
                    <MenuItem value="openai">OpenAI</MenuItem>
                    <MenuItem value="anthropic">Anthropic</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('llmEndpoint')} helpText={t('llmEndpointHelp')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLlmEndpoint')} value={settings.llm_endpoint || ''} onChange={e => setSettings({ ...settings, llm_endpoint: e.target.value })} disabled />
                </FormField>
                <FormField label={t('llmModel')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLlmModel')} value={settings.llm_model || ''} onChange={e => setSettings({ ...settings, llm_model: e.target.value })} disabled />
                </FormField>
                <FormField label={t('llmApiKey')} helpText={t('llmApiKeyHelp')}>
                  <TextField size="small" fullWidth type="password" placeholder={t('llmApiKeyPlaceholder')} value={settings.llm_api_key || ''} onChange={e => setSettings({ ...settings, llm_api_key: e.target.value })} disabled />
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('logLevel')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <FormField label={t('logLevel')} helpText={t('settingsHelpLogLevel')}>
                  <Select size="small" value={settings.log_level || 'info'} onChange={e => setSettings({ ...settings, log_level: e.target.value })}>
                    <MenuItem value="debug">{t('settingsLogLevelDebug')}</MenuItem>
                    <MenuItem value="info">{t('settingsLogLevelInfo')}</MenuItem>
                    <MenuItem value="warn">{t('settingsLogLevelWarn')}</MenuItem>
                    <MenuItem value="error">{t('settingsLogLevelError')}</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('logFilePath')} helpText={t('settingsHelpLogFilePath')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderLogFilePath')} value={settings.log_file_path || ''} onChange={e => setSettings({ ...settings, log_file_path: e.target.value })} />
                </FormField>
                <FormField label={t('logRotationSize')} helpText={t('settingsHelpLogRotationSize')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} inputProps={{ min: 1, max: 1024 }} value={settings.log_rotation_size_mb ?? 10} onChange={e => setSettings({ ...settings, log_rotation_size_mb: safeNumber(e.target.value, settings.log_rotation_size_mb ?? 10) })} />
                </FormField>
                <FormField label={t('logRotationCount')} helpText={t('settingsHelpLogRotationCount')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} inputProps={{ min: 1, max: 100 }} value={settings.log_rotation_count ?? 5} onChange={e => setSettings({ ...settings, log_rotation_count: safeNumber(e.target.value, settings.log_rotation_count ?? 5) })} />
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('webhookUrl')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <FormField label={t('webhookConfigured')} helpText={t('settingsHelpWebhookUrl')}>
                  <TextField size="small" fullWidth placeholder={settings.webhook_configured ? t('settingsPlaceholderWebhookUrlConfigured') : t('settingsPlaceholderWebhookUrl')} value={settings.webhook_url || ''} onChange={e => setSettings({ ...settings, webhook_url: e.target.value })} />
                </FormField>
                <FormField label={t('webhookPayloadTemplate')} helpText={t('settingsHelpWebhookPayloadTemplate')}>
                  <TextField size="small" fullWidth placeholder={t('settingsPlaceholderWebhookPayloadTemplate')} value={settings.webhook_payload_template || ''} onChange={e => setSettings({ ...settings, webhook_payload_template: e.target.value })} />
                </FormField>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('configManagement')}</Typography>
              <Box sx={{ display: 'flex', gap: 1 }}>
                <Button variant="outlined" onClick={handleExport} disabled={isExporting}>{isExporting ? <CircularProgress size={20} /> : t('exportConfig')}</Button>
                <input type="file" accept=".json" onChange={handleImport} id="import-config-input" style={{ display: 'none' }} />
                <Button variant="outlined" onClick={() => document.getElementById('import-config-input')?.click()} disabled={importPreviewLoading || isImporting}>
                  {(importPreviewLoading || isImporting) ? <CircularProgress size={20} /> : t('importConfig')}
                </Button>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                <Button variant="contained" onClick={handleAdvancedSave} disabled={savingLLM}>{savingLLM ? t('saving') : t('save')}</Button>
                <Button variant="outlined" onClick={() => setResetDefaultsOpen(true)}>{t('resetDefaults')}</Button>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'error.main' }}>{t('dangerousZone')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
                <Typography variant="subtitle2" sx={{ color: 'text.secondary' }}>{t('logPreviewCleanup')}</Typography>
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
                <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                  <Button variant="outlined" color="error" disabled={logCleaningUp} onClick={handlePreviewCleanup}>{logCleaningUp ? t('loading') : t('logPreviewCleanup')}</Button>
                  <Button variant="contained" color="error" disabled={logCleaningUp || !logPreviewResult} onClick={handleConfirmCleanup}>{t('logConfirmCleanup')}</Button>
                </Box>
                {logPreviewResult !== null && (
                  <Typography variant="caption" color="warning.main">
                    {t('logWouldDelete').replace('{count}', String(logPreviewResult))}
                  </Typography>
                )}
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box id="setting-log-retention" sx={{ ...(highlightedSetting === 'setting-log-retention' ? { boxShadow: '0 0 0 2px #1976d2', borderRadius: 1 } : {}) }}>
              <Typography variant="h5" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierSaveRequired')}</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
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
                  }}>
                    <MenuItem value="never">{t('settingsNever')}</MenuItem>
                    <MenuItem value="daily">{t('settingsDaily')}</MenuItem>
                    <MenuItem value="weekly">{t('settingsWeekly')}</MenuItem>
                    <MenuItem value="monthly">{t('settingsMonthly')}</MenuItem>
                  </Select>
                </FormField>
                <FormField label={t('settingsMaxLogAge')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} value={settings.log_retention_days ?? 30} onChange={e => setSettings({ ...settings, log_retention_days: safeNumber(e.target.value, settings.log_retention_days ?? 30) })} />
                </FormField>
                <FormField label={t('settingsMaxTaskRecords')}>
                  <TextField size="small" type="number" sx={{ width: '120px' }} value={settings.log_retention_count ?? 1000} onChange={e => setSettings({ ...settings, log_retention_count: safeNumber(e.target.value, settings.log_retention_count ?? 1000) })} />
                </FormField>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
                  <Button variant="contained" onClick={handleLogSettingsSave} disabled={savingLog}>{savingLog ? t('saving') : t('save')}</Button>
                  <Button variant="outlined" size="small" onClick={handleRunCleanupNow} disabled={cleanupLoading}>
                    {cleanupLoading ? <CircularProgress size={20} /> : t('settingsRunCleanupNow')}
                  </Button>
                </Box>
              </Box>
            </Box>

            <Divider sx={{ my: 2 }} />
            <Box>
              <Typography variant="h5" sx={{ mb: 2, color: 'error.main' }}>{t('factoryReset')}</Typography>
              <Alert severity="warning" sx={{ '& .MuiAlert-message': { width: '100%' } }}>
                <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, maxWidth: 600 }}>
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
      </Box>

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
                sx={{ mb: 1, mx: 'auto', maxWidth: 200 }}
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
              <CheckCircleIcon color="success" sx={{ fontSize: 40, mb: 1 }} />
              <Typography variant="h6">{t('restartSuccess')}</Typography>
            </>
          )}
          {restartStatus === 'timeout' && (
            <>
              <ErrorIcon color="error" sx={{ fontSize: 40, mb: 1 }} />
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

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={setDockPath}
          onClose={() => setShowFolderPicker(false)}
        />
      )}

      {showDataPathPicker && (
        <FolderPickerModal
          onSelect={(path) => { setSettings({ ...settings, db_path: path }); setShowDataPathPicker(false); }}
          onClose={() => setShowDataPathPicker(false)}
        />
      )}

      {deleteDockId && (
        <DockDeleteConfirmModal
          dockId={deleteDockId}
          onConfirm={handleDeleteDock}
          onClose={() => setDeleteDockId(null)}
        />
      )}

      {editPreview && editingDockId && (
        <DockEditPreviewModal
          preview={editPreview}
          dockId={editingDockId}
          patch={{ name: dockName, root_path: dockPath, naming_strategy: dockStrategy }}
          onDone={handleEditPreviewDone}
          onClose={() => setEditPreview(null)}
        />
      )}

      <Dialog open={confirmNonEmpty !== null} onClose={() => setConfirmNonEmpty(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('nonEmptyConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t('nonEmptyConfirmMessage').replace('{path}', confirmNonEmpty || '')}
          </Alert>
          {namingWarnings.length > 0 && namingWarnings.map(v => {
            if (v === 'separator') return <Alert key={v} severity="warning" sx={{ mb: 1 }}>{t('namingStrategySeparator')}</Alert>;
            if (v === 'too_long') return <Alert key={v} severity="error" sx={{ mb: 1 }}>{t('namingStrategyTooLong')}</Alert>;
            return <Alert key={v} severity="warning" sx={{ mb: 1 }}>{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</Alert>;
          })}
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', mt: 1 }}>
            <Button onClick={() => setConfirmNonEmpty(null)}>{t('cancel')}</Button>
            <Button variant="contained" onClick={async () => {
              setConfirmNonEmpty(null);
              await doCreateDock();
            }}>{t('confirm')}</Button>
          </Box>
        </DialogContent>
      </Dialog>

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
              <Box component="pre" sx={{ maxHeight: 400, overflow: 'auto', p: 1, bgcolor: 'action.hover', borderRadius: 1, fontSize: '0.75rem' }}>
                {JSON.stringify(importPreview?.diff, null, 2)}
              </Box>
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
          {factoryResetStep === 0 ? (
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
                placeholder="RESET"
                sx={{ mb: 2 }}
              />
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                <Button onClick={() => { setFactoryResetOpen(false); setFactoryResetStep(0); setFactoryResetInput(''); }}>{t('cancel')}</Button>
                <Button variant="contained" color="error" onClick={handleFactoryReset} disabled={factoryResetInput.toUpperCase() !== 'RESET' || factoryResetLoading}>
                  {factoryResetLoading ? t('factoryResetRunning') : t('factoryReset')}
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
          <Button variant="contained" color="warning" onClick={() => {
            if (pendingTab) navigate(`/settings/${pendingTab}`);
            setPendingTab(null);
            setEditingDockId(null);
            setDockName('');
            setDockPath('');
            setDockStrategy('{owner}/{repo}/{type}');
            setDockGroupName('');
            setUnsavedChanges(false);
            initialEditRef.current = null;
          }}>{t('unsavedChangesLeave')}</Button>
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
    </ErrorBoundary>
  );
}