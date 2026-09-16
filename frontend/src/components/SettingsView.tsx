import { useState, useEffect } from 'react';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { Box, Typography, Select, MenuItem, TextField, Button, Switch, Tabs, Tab, Dialog, DialogContent } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import type { FontSize } from '../theme/index';
import { api } from '../api';
import type { Settings, Dock, DockEditPreview, LogCleanupFilter, PlatformQuota, Platform } from '../domain';
import { FolderPickerModal } from './FolderPickerModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { DockEditPreviewModal } from './DockEditPreviewModal';

type TabName = 'program' | 'docks' | 'appearance' | 'advanced' | 'logs';

export function SettingsView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, refresh, docks, setLang, schedulerStatus, refreshScheduler } = useConfig();
  const { fontSize, setFontSize } = useColorMode();
  const navigate = useNavigate();
  const { tab } = useParams<{ tab: string }>();
  const validTabs: TabName[] = ['program', 'docks', 'appearance', 'advanced', 'logs'];
  const currentTab: TabName = validTabs.includes(tab as TabName) ? (tab as TabName) : 'program';
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);
  const [showDataPathPicker, setShowDataPathPicker] = useState(false);

  // Log management filter state
  const [logFilter, setLogFilter] = useState<LogCleanupFilter>({});
  const [logStatusFilter, setLogStatusFilter] = useState<string[]>([]);
  const [logPreviewResult, setLogPreviewResult] = useState<number | null>(null);
  const [logCleaningUp, setLogCleaningUp] = useState(false);

  // Platform quota state
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [platformQuotas, setPlatformQuotas] = useState<Record<string, PlatformQuota | null>>({});
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [countdowns, setCountdowns] = useState<Record<string, number | null>>({});
  const [tokenInputs, setTokenInputs] = useState<Record<string, string>>({});
  const [tokenStatuses, setTokenStatuses] = useState<Record<string, boolean>>({});

  // Dock form
  const [dockName, setDockName] = useState('');
  const [dockPath, setDockPath] = useState('');
  const [dockStrategy, setDockStrategy] = useState('{owner}/{repo}/{type}');
  const [editingDockId, setEditingDockId] = useState<string | null>(null);
  const [pathStatus, setPathStatus] = useState<'idle' | 'validating' | 'valid' | 'invalid' | 'drive_not_exist' | 'non_empty'>('idle');
  const [namingWarnings, setNamingWarnings] = useState<string[]>([]);

  const KNOWN_VARS = ['owner', 'repo', 'branch', 'type', 'host'];

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => {});
  }, []);

  const platformDisplayName = (p: string) => {
    const map: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab' };
    return map[p] || p.charAt(0).toUpperCase() + p.slice(1);
  };

  const fetchPlatformsAndQuotas = async () => {
    setQuotaLoading(true);
    try {
      const ps = await api.getPlatforms();
      setPlatforms(ps);
      const quotas: Record<string, PlatformQuota | null> = {};
      for (const p of ps) {
        try {
          quotas[p.platform] = await api.getPlatformQuota(p.platform);
        } catch {
          quotas[p.platform] = null;
        }
      }
      setPlatformQuotas(quotas);
      const statuses: Record<string, boolean> = {};
      for (const p of ps) {
        try {
          const res = await api.getPlatformToken(p.platform);
          statuses[p.platform] = res.configured;
        } catch {
          statuses[p.platform] = false;
        }
      }
      setTokenStatuses(statuses);
    } catch {
      setPlatforms([]);
    }
    setQuotaLoading(false);
  };

  useEffect(() => {
    fetchPlatformsAndQuotas();
    const interval = setInterval(fetchPlatformsAndQuotas, 60_000);
    return () => clearInterval(interval);
  }, []);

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
    if (!dockPath || dockPath.length < 2) { setPathStatus('idle'); return; }
    const timer = setTimeout(async () => {
      setPathStatus('validating');
      try {
      const result = await api.systemValidate(dockPath);
      if (!result.exists) {
        const driveMatch = dockPath.match(/^([A-Za-z]:)[\\/]/);
        if (driveMatch) {
          try {
            await api.systemBrowse(driveMatch[1] + '\\');
            setPathStatus('idle');
          } catch {
            setPathStatus('drive_not_exist');
          }
        } else {
          setPathStatus('idle');
        }
        return;
      }
      if (!result.is_dir) { setPathStatus('invalid'); return; }
      const entries = await api.systemBrowse(dockPath);
      setPathStatus(entries.length > 0 ? 'non_empty' : 'valid');
    } catch {
      setPathStatus(/^[A-Za-z]:[\\/]/.test(dockPath) ? 'drive_not_exist' : 'invalid');
    }
    }, 500);
    return () => clearTimeout(timer);
  }, [dockPath]);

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

  const namingPreview = (() => {
    if (!dockStrategy) return '';
    return dockStrategy
      .replace(/\{owner\}/g, 'octocat')
      .replace(/\{repo\}/g, 'hello-world')
      .replace(/\{branch\}/g, 'main')
      .replace(/\{type\}/g, 'source')
      .replace(/\{host\}/g, 'github.com');
  })();

  const pollForRestart = (url: string) => {
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        clearInterval(interval);
        setRestartCountdown(null);
        onToast({ message: t('reconnectFailed'), type: 'error' });
        return;
      }
      try {
        await fetch(`${url}/api/settings`);
        clearInterval(interval);
        window.location.href = url;
      } catch {
        // Still down, keep polling
      }
    }, 1000);
  };

  const startRestartFlow = async (newPort?: number) => {
    setRestartCountdown(5);
    const timer = setInterval(() => {
      setRestartCountdown(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(timer);
          api.restartServer().then(() => {
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          }).catch(() => {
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
    setSaving(true);
    try {
      await api.updateSettings({ listen_port: newPort });
      await startRestartFlow(newPort);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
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
    setSaving(true);
    try {
      await api.updateSettings({ db_path: settings.db_path || undefined });
      await startRestartFlow();
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };

  const handleInstantSave = async (key: string, value: any) => {
    if (!settings) return;
    const oldValue = (settings as any)[key];
    const updated = { ...settings, [key]: value };
    setSettings(updated);
    if (key === 'theme') {
      document.documentElement.setAttribute('data-theme', value || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    }
    if (key === 'language') {
      setLang(value as 'en' | 'zh');
    }
    if (key === 'font_size') {
      document.documentElement.setAttribute('data-font-size', value || 'base');
      setFontSize(value as FontSize);
    }
    try {
      await api.updateSettings({ [key]: value || undefined });
    } catch {
      setSettings({ ...settings, [key]: oldValue });
      if (key === 'theme') {
        document.documentElement.setAttribute('data-theme', oldValue || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
      }
      if (key === 'language') {
        setLang(oldValue as 'en' | 'zh');
      }
      if (key === 'font_size') {
        document.documentElement.setAttribute('data-font-size', oldValue || 'base');
        setFontSize(oldValue as FontSize);
      }
      onToast({ message: t('instantSaveFailed'), type: 'error' });
    }
  };

  const handleProgramSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({
        default_proxy: settings.default_proxy || undefined,
        cache_ttl_days: settings.cache_ttl_days,
        pause_timeout_hours: settings.pause_timeout_hours,
        git_path: settings.git_path || undefined,
        scheduled_checksum_action: settings.scheduled_checksum_action || undefined,
        disk_space_threshold_gb: settings.disk_space_threshold_gb,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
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
    setSaving(true);
    try {
      await api.updateSettings({
        log_auto_cleanup_interval: settings.log_auto_cleanup_interval,
        log_retention_days: settings.log_retention_days,
        log_retention_count: settings.log_retention_count,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };

  const handleAdvancedSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({
        llm_api_format: settings.llm_api_format || undefined,
        llm_endpoint: settings.llm_endpoint || undefined,
        llm_model: settings.llm_model || undefined,
        llm_api_key: settings.llm_api_key || undefined,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };

  const handleExport = async () => {
    try {
      const config = await api.exportConfig();
      const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'repoharbor-config.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await api.importConfig(text);
      await refresh();
      const updated = await api.getSettings();
      setSettings(updated);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (err) {
      onToast({ message: `${err instanceof Error ? err.message : String(err)}`, type: 'error' });
    }
  };

  const handleCreateDock = async () => {
    if (editingDockId) {
      const existingDock = docks.find(d => d.id === editingDockId);
      if (existingDock) {
        const rootChanged = dockPath !== existingDock.root_path;
        const namingChanged = dockStrategy !== existingDock.naming_strategy;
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
        await api.updateDock(editingDockId, { name: dockName, root_path: dockPath, naming_strategy: dockStrategy });
        await refresh();
        setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); setEditingDockId(null);
        onToast({ message: t('settingsSaved'), type: 'success' });
      } catch (e) {
        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      }
    } else {
      try {
        await api.createDock(dockName, dockPath, dockStrategy);
        await refresh();
        onToast({ message: t('settingsSaved'), type: 'success' });
      } catch (e) {
        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      }
    }
  };

  const handleEditPreviewDone = () => {
    setEditPreview(null);
    setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); setEditingDockId(null);
    refresh();
    onToast({ message: t('settingsSaved'), type: 'success' });
  };

  const handleEditDock = (dock: Dock) => {
    setEditingDockId(dock.id);
    setDockName(dock.name);
    setDockPath(dock.root_path);
    setDockStrategy(dock.naming_strategy);
  };

  const [deleteDockId, setDeleteDockId] = useState<string | null>(null);
  const [editPreview, setEditPreview] = useState<DockEditPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const handleDeleteDock = async (deleteFiles: boolean) => {
    if (!deleteDockId) return;
    try {
      await api.deleteDock(deleteDockId, deleteFiles);
      setDeleteDockId(null);
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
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

  const handleTogglePlatform = async (platform: string, enabled: boolean) => {
    try {
      await api.setPlatformEnabled(platform, enabled);
      setPlatforms(prev => prev.map(p => p.platform === platform ? { ...p, enabled } : p));
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  if (tab && !validTabs.includes(tab as TabName)) {
    return <Navigate to="/settings/program" replace />;
  }

  if (!settings) return <Box sx={{ p: 3 }}><Typography>{t('loading')}</Typography></Box>;

  return (
    <>
      <Box sx={{ px: 3, py: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Typography variant="h1">{t('navSettings')}</Typography>
      </Box>

      <Box sx={{ p: 3 }}>
        <Tabs value={currentTab} onChange={(_, v: string) => navigate(`/settings/${v}`)}>
          <Tab value="program" label={t('settingsProgram')} />
          <Tab value="docks" label={t('settingsDocks')} />
          <Tab value="appearance" label={t('settingsAppearance')} />
          <Tab value="advanced" label={t('settingsAdvanced')} />
          <Tab value="logs" label={t('settingsLogs')} />
        </Tabs>

        <Box sx={{ mt: 2 }}>
          {currentTab === 'program' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierInstant')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('autoStart')}</Typography>
                  <Switch checked={settings.auto_start} onChange={handleAutoStartToggle} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('settingsDefaultLandingPage')}</Typography>
                  <Select size="small" value={settings.default_landing_page || 'dashboard'} onChange={e => handleInstantSave('default_landing_page', e.target.value)}>
                    <MenuItem value="dashboard">{t('navDashboard')}</MenuItem>
                    <MenuItem value="repositories">{t('navRepositories')}</MenuItem>
                    <MenuItem value="tasks">{t('navTasks')}</MenuItem>
                    <MenuItem value="settings">{t('navSettings')}</MenuItem>
                  </Select>
                </Box>
              </Box>

              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('apiQuota')}</Typography>
                {platforms.length > 0 ? (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {platforms.map(p => {
                      const q = platformQuotas[p.platform];
                      const cd = countdowns[p.platform];
                      return (
                        <Box key={p.platform} sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 1, bgcolor: 'action.hover', borderRadius: 1 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                            <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0, fontWeight: 600 }}>{platformDisplayName(p.platform)}</Typography>
                            <Switch checked={p.enabled} onChange={e => handleTogglePlatform(p.platform, e.target.checked)} />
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
                                <Typography component="span" variant="caption" sx={{ fontFamily: 'monospace' }}>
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
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                            <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('platformToken')}</Typography>
                            <TextField
                              size="small"
                              type="password"
                              placeholder={tokenStatuses[p.platform] ? '••••••••' : t('platformTokenHint').replace('{platform}', platformDisplayName(p.platform))}
                              value={tokenInputs[p.platform] || ''}
                              onChange={e => setTokenInputs({ ...tokenInputs, [p.platform]: e.target.value })}
                            />
                            <Button size="small" variant="contained" onClick={() => handleSaveToken(p.platform)} disabled={!tokenInputs[p.platform]}>{t('save')}</Button>
                            {tokenStatuses[p.platform] && (
                              <Button size="small" variant="contained" color="error" onClick={() => handleDeleteToken(p.platform)}>{t('delete')}</Button>
                            )}
                          </Box>
                        </Box>
                      );
                    })}
                    <Button size="small" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</Button>
                  </Box>
                ) : (
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <Typography variant="caption" color="text.secondary">{t('quotaUnknown')}</Typography>
                    <Button size="small" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</Button>
                  </Box>
                )}
              </Box>

              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierSaveRequired')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('defaultProxy')}</Typography>
                  <TextField size="small" placeholder="http://127.0.0.1:7890" value={settings.default_proxy || ''} onChange={e => setSettings({ ...settings, default_proxy: e.target.value })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('cacheTtl')}</Typography>
                  <TextField size="small" type="number" value={settings.cache_ttl_days} onChange={e => setSettings({ ...settings, cache_ttl_days: Number(e.target.value) })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('pauseTimeout')}</Typography>
                  <TextField size="small" type="number" value={settings.pause_timeout_hours} onChange={e => setSettings({ ...settings, pause_timeout_hours: Number(e.target.value) })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('gitPath')}</Typography>
                  <TextField size="small" placeholder="(use PATH)" value={settings.git_path || ''} onChange={e => setSettings({ ...settings, git_path: e.target.value })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('schedulerRunning')}</Typography>
                  <Switch checked={schedulerStatus?.enabled ?? false} onChange={async () => {
                    if (schedulerStatus) {
                      await api.toggleScheduler(!schedulerStatus.enabled);
                      await refreshScheduler();
                    }
                  }} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('scheduledChecksumAction')}</Typography>
                  <Select size="small" value={settings.scheduled_checksum_action || 'skip_mismatched'} onChange={e => setSettings({ ...settings, scheduled_checksum_action: e.target.value })}>
                    <MenuItem value="skip_mismatched">{t('skipMismatched')}</MenuItem>
                    <MenuItem value="overwrite">{t('overwriteFiles')}</MenuItem>
                    <MenuItem value="keep_existing">{t('keepExisting')}</MenuItem>
                  </Select>
                  <Typography variant="caption" color="text.secondary">{t('scheduledChecksumActionHint')}</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('diskSpaceThreshold')}</Typography>
                  <TextField size="small" type="number" inputProps={{ min: 1 }} value={settings.disk_space_threshold_gb ?? 1} onChange={e => setSettings({ ...settings, disk_space_threshold_gb: Number(e.target.value) })} />
                  <Typography variant="caption" color="text.secondary">{t('diskSpaceThresholdHint')}</Typography>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                  <Button variant="contained" onClick={handleProgramSave} disabled={saving}>{saving ? t('saving') : t('save')}</Button>
                </Box>
              </Box>

              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierRestartRequired')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('listenPort')}</Typography>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" type="number" inputProps={{ min: 1, max: 65535 }} sx={{ width: '120px' }} value={settings.listen_port ?? 8427} onChange={e => setSettings({ ...settings, listen_port: Number(e.target.value) })} />
                    <Button variant="contained" onClick={handlePortSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</Button>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('dataPath')}</Typography>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" value={settings.db_path || ''} onChange={e => setSettings({ ...settings, db_path: e.target.value })} placeholder="(default)" />
                    <Button variant="outlined" onClick={() => setShowDataPathPicker(true)}>{t('browse')}</Button>
                    <Button variant="contained" onClick={handleDataPathSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</Button>
                  </Box>
                </Box>
              </Box>
            </Box>
          )}

          {currentTab === 'docks' && (
            <Box>
              {docks.map(dock => (
                <Box key={dock.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1, borderBottom: 1, borderColor: 'divider' }}>
                  <Box sx={{ flex: 1 }}>
                    <Typography variant="h5">{dock.name}</Typography>
                    <Typography variant="body2" color="text.secondary">{dock.root_path}</Typography>
                    <Typography variant="body2" color="text.secondary">{dock.naming_strategy}</Typography>
                  </Box>
                  <Switch title={dock.scheduler_enabled ? t('dockSchedulerEnabled') : t('dockSchedulerDisabled')} checked={dock.scheduler_enabled} onChange={async () => {
                    try {
                      await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
                      await refresh();
                    } catch (e) {
                      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
                    }
                  }} />
                  <Box sx={{ display: 'flex', gap: 0.5 }}>
                    <Button size="small" onClick={() => handleEditDock(dock)}>{t('edit')}</Button>
                    <Button size="small" variant="contained" color="error" onClick={() => setDeleteDockId(dock.id)}>{t('delete')}</Button>
                  </Box>
                </Box>
              ))}
              {docks.length === 0 && (
                <Box sx={{ py: 4, textAlign: 'center' }}>
                  <Typography>{t('noDocks')}</Typography>
                  <Typography variant="body2" color="text.secondary">{t('noDocksHint')}</Typography>
                </Box>
              )}

              <Box sx={{ mt: 3, pt: 2, borderTop: 1, borderColor: 'divider' }}>
                <Typography variant="subtitle2" sx={{ mb: 2 }}>
                  {editingDockId ? t('editDock') : t('addDock')}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('dockName')}</Typography>
                  <TextField size="small" value={dockName} onChange={e => setDockName(e.target.value)} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('rootPath')}</Typography>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <TextField size="small" value={dockPath} onChange={e => setDockPath(e.target.value)} />
                    <Button variant="outlined" onClick={() => setShowFolderPicker(true)}>...</Button>
                  </Box>
                  {pathStatus === 'validating' && <Typography variant="caption" color="text.secondary">{t('pathValidating')}</Typography>}
                  {pathStatus === 'valid' && <Typography variant="caption" color="success.main">{t('pathAccessible')}</Typography>}
                  {pathStatus === 'invalid' && <Typography variant="caption" color="error.main">{t('pathInvalid')}</Typography>}
                  {pathStatus === 'drive_not_exist' && <Typography variant="caption" color="error.main">{t('pathDriveNotExist')}</Typography>}
                  {pathStatus === 'non_empty' && <Typography variant="caption" color="warning.main">{t('directoryNotEmpty')}</Typography>}
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('namingStrategy')}</Typography>
                  <TextField size="small" value={dockStrategy} onChange={e => setDockStrategy(e.target.value)} placeholder="{owner}/{repo}/{type}" />
                  <Typography variant="caption" color="text.secondary">{t('namingStrategyHint')}</Typography>
                  {namingWarnings.length > 0 && namingWarnings.map(v => {
                    if (v === 'separator') return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategySeparator')}</Typography>;
                    if (v === 'too_long') return <Typography key={v} variant="caption" color="error.main">{t('namingStrategyTooLong')}</Typography>;
                    return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</Typography>;
                  })}
                  {namingPreview && (
                    <Box sx={{ mt: 0.25 }}>
                      <Typography variant="caption" sx={{ opacity: 0.7 }}>{t('namingStrategyPreview')}: </Typography>
                      <Box component="code" sx={{ bgcolor: 'action.hover', px: 0.5, py: 0.25, borderRadius: 0.5, fontSize: '0.875rem' }}>{namingPreview}</Box>
                    </Box>
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                  {editingDockId && <Button variant="outlined" onClick={() => { setEditingDockId(null); setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); }}>{t('cancel')}</Button>}
                  <Button variant="contained" onClick={handleCreateDock} disabled={!dockName || !dockPath || previewLoading}>
                    {previewLoading ? t('loading') : editingDockId ? (dockPath !== docks.find(d => d.id === editingDockId)?.root_path || dockStrategy !== docks.find(d => d.id === editingDockId)?.naming_strategy ? t('previewChanges') : t('save')) : t('create')}
                  </Button>
                </Box>
              </Box>
            </Box>
          )}

          {currentTab === 'appearance' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('theme')}</Typography>
                <Select size="small" value={settings.theme || ''} onChange={e => handleInstantSave('theme', e.target.value || null)}>
                  <MenuItem value="">{t('themeSystem')}</MenuItem>
                  <MenuItem value="light">{t('themeLight')}</MenuItem>
                  <MenuItem value="dark">{t('themeDark')}</MenuItem>
                </Select>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('language')}</Typography>
                <Select size="small" value={settings.language || 'en'} onChange={e => handleInstantSave('language', e.target.value)}>
                  <MenuItem value="en">{t('english')}</MenuItem>
                  <MenuItem value="zh">{t('chinese')}</MenuItem>
                </Select>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('fontSize')}</Typography>
                <Select size="small" value={fontSize} onChange={e => handleInstantSave('font_size', e.target.value)}>
                  <MenuItem value="small">{t('fontSizeSmall')}</MenuItem>
                  <MenuItem value="base">{t('fontSizeMedium')}</MenuItem>
                  <MenuItem value="large">{t('fontSizeLarge')}</MenuItem>
                </Select>
              </Box>
            </Box>
          )}

          {currentTab === 'advanced' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('llmSettings')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('llmApiFormat')}</Typography>
                  <Select size="small" value={settings.llm_api_format || ''} onChange={e => setSettings({ ...settings, llm_api_format: e.target.value || null })}>
                    <MenuItem value="">—</MenuItem>
                    <MenuItem value="openai">OpenAI</MenuItem>
                    <MenuItem value="anthropic">Anthropic</MenuItem>
                  </Select>
                  <Typography variant="caption" color="text.secondary">OpenAI / Anthropic</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('llmEndpoint')}</Typography>
                  <TextField size="small" placeholder="https://api.openai.com/v1" value={settings.llm_endpoint || ''} onChange={e => setSettings({ ...settings, llm_endpoint: e.target.value })} />
                  <Typography variant="caption" color="text.secondary">API request URL</Typography>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('llmModel')}</Typography>
                  <TextField size="small" placeholder="gpt-4o" value={settings.llm_model || ''} onChange={e => setSettings({ ...settings, llm_model: e.target.value })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('llmApiKey')}</Typography>
                  <TextField size="small" type="password" placeholder="(optional)" value={settings.llm_api_key || ''} onChange={e => setSettings({ ...settings, llm_api_key: e.target.value })} />
                  <Typography variant="caption" color="text.secondary">Used for AI-assisted exception analysis</Typography>
                </Box>
              </Box>

              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('configManagement')}</Typography>
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <Button variant="outlined" onClick={handleExport}>{t('exportConfig')}</Button>
                  <input type="file" accept=".json" onChange={handleImport} id="import-config-input" style={{ display: 'none' }} />
                  <Button variant="outlined" onClick={() => document.getElementById('import-config-input')?.click()}>{t('importConfig')}</Button>
                </Box>
              </Box>

              <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                <Button variant="contained" onClick={handleAdvancedSave} disabled={saving}>{saving ? t('saving') : t('save')}</Button>
              </Box>
            </Box>
          )}

          {currentTab === 'logs' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('logPreviewCleanup')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('dock')}</Typography>
                  <Select size="small" value={logFilter.dock_id || ''} onChange={e => setLogFilter({ ...logFilter, dock_id: e.target.value || undefined })}>
                    <MenuItem value="">{t('logAllDocks')}</MenuItem>
                    {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                  </Select>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('dateFrom')}</Typography>
                  <TextField size="small" type="date" value={logFilter.start_date || ''} onChange={e => setLogFilter({ ...logFilter, start_date: e.target.value || undefined })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('dateTo')}</Typography>
                  <TextField size="small" type="date" value={logFilter.end_date || ''} onChange={e => setLogFilter({ ...logFilter, end_date: e.target.value || undefined })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('status')}</Typography>
                  <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                    {['success', 'failed', 'cancelled', 'interrupted'].map(s => (
                      <Box key={s} sx={{ display: 'flex', gap: 0.25, alignItems: 'center' }}>
                        <Switch size="small" checked={logStatusFilter.includes(s)} onChange={e => {
                          if (e.target.checked) setLogStatusFilter([...logStatusFilter, s]);
                          else setLogStatusFilter(logStatusFilter.filter(v => v !== s));
                        }} />
                        <Typography variant="body2">{s === 'success' ? t('statusSuccess') : s === 'failed' ? t('statusFailed') : s === 'cancelled' ? t('statusCancelled') : t('statusInterrupted')}</Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('logSource')}</Typography>
                  <Select size="small" value={logFilter.source || ''} onChange={e => setLogFilter({ ...logFilter, source: e.target.value || undefined })}>
                    <MenuItem value="">{t('logAllSources')}</MenuItem>
                    <MenuItem value="manual">{t('logSourceManual')}</MenuItem>
                    <MenuItem value="scheduler">{t('logSourceScheduler')}</MenuItem>
                  </Select>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                  <Button variant="outlined" disabled={logCleaningUp} onClick={handlePreviewCleanup}>{logCleaningUp ? t('loading') : t('logPreviewCleanup')}</Button>
                  <Button variant="contained" color="error" disabled={logCleaningUp || !logPreviewResult} onClick={handleConfirmCleanup}>{t('logConfirmCleanup')}</Button>
                </Box>
                {logPreviewResult !== null && (
                  <Typography variant="caption" color="warning.main">
                    {t('logWouldDelete').replace('{count}', String(logPreviewResult))}
                  </Typography>
                )}
              </Box>

              <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 2, color: 'text.secondary' }}>{t('tierSaveRequired')}</Typography>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('logAutoCleanupInterval')}</Typography>
                  <TextField size="small" type="number" inputProps={{ min: 60 }} value={settings.log_auto_cleanup_interval ?? 300} onChange={e => setSettings({ ...settings, log_auto_cleanup_interval: Number(e.target.value) })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('logRetentionDays')}</Typography>
                  <TextField size="small" type="number" value={settings.log_retention_days ?? 30} onChange={e => setSettings({ ...settings, log_retention_days: Number(e.target.value) })} />
                </Box>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography component="label" variant="body2" sx={{ minWidth: 120, flexShrink: 0 }}>{t('logRetentionCount')}</Typography>
                  <TextField size="small" type="number" value={settings.log_retention_count ?? 1000} onChange={e => setSettings({ ...settings, log_retention_count: Number(e.target.value) })} />
                </Box>
                <Box sx={{ display: 'flex', gap: 1, mt: 2 }}>
                  <Button variant="contained" onClick={handleLogSettingsSave} disabled={saving}>{saving ? t('saving') : t('save')}</Button>
                </Box>
              </Box>
            </Box>
          )}
        </Box>
      </Box>

      <Dialog open={restartCountdown !== null} maxWidth="xs" fullWidth>
        <DialogContent sx={{ textAlign: 'center' }}>
          <Typography variant="h6" sx={{ mb: 1 }}>
            {t('restartingIn').replace('{seconds}', String(restartCountdown))}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t('reconnectHint')}
          </Typography>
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
        <ConfirmDeleteModal
          type="dock"
          id={deleteDockId}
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
    </>
  );
}