import { useState, useEffect } from 'react';
import { useParams, Navigate, NavLink } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Settings, Dock, DockEditPreview, LogCleanupFilter, PlatformQuota, Platform } from '../domain';
import { FolderPickerModal } from './FolderPickerModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { DockEditPreviewModal } from './DockEditPreviewModal';

type Tab = 'program' | 'docks' | 'appearance' | 'advanced' | 'logs';

export function SettingsView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, refresh, docks, setLang, schedulerStatus, refreshScheduler } = useConfig();
  const { tab } = useParams<{ tab: string }>();
  const validTabs: Tab[] = ['program', 'docks', 'appearance', 'advanced', 'logs'];
  const currentTab: Tab = validTabs.includes(tab as Tab) ? (tab as Tab) : 'program';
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
    const newPort = settings.listen_port || 8080;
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
      document.documentElement.setAttribute('data-font-size', value || 'medium');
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
        document.documentElement.setAttribute('data-font-size', oldValue || 'medium');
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

  if (tab && !validTabs.includes(tab as Tab)) {
    return <Navigate to="/settings/program" replace />;
  }

  if (!settings) return <div className="main-body">{t('loading')}</div>;

  return (
    <>
      <div className="main-header">
        <span className="main-header-title">{t('navSettings')}</span>
      </div>

      <div className="main-body">
        <div className="settings-tabs">
          <NavLink to="/settings/program" className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}>{t('settingsProgram')}</NavLink>
          <NavLink to="/settings/docks" className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}>{t('settingsDocks')}</NavLink>
          <NavLink to="/settings/appearance" className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}>{t('settingsAppearance')}</NavLink>
          <NavLink to="/settings/advanced" className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}>{t('settingsAdvanced')}</NavLink>
          <NavLink to="/settings/logs" className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}>{t('settingsLogs')}</NavLink>
        </div>

        <div className="settings-section">
          {currentTab === 'program' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              <div>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierInstant')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('autoStart')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={settings.auto_start} onChange={handleAutoStartToggle} />
                    <span className="toggle-slider" />
                  </label>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('settingsDefaultLandingPage')}</label>
                  <select className="select" value={settings.default_landing_page || 'dashboard'} onChange={e => handleInstantSave('default_landing_page', e.target.value)}>
                    <option value="dashboard">{t('navDashboard')}</option>
                    <option value="repositories">{t('navRepositories')}</option>
                    <option value="tasks">{t('navTasks')}</option>
                    <option value="settings">{t('navSettings')}</option>
                    <option value="storage-stats">{t('navStorageStats')}</option>
                  </select>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('apiQuota')}</h4>
                {platforms.length > 0 ? (
                  <div className="flex-col" style={{ gap: 'var(--space-3)' }}>
                    {platforms.map(p => {
                      const q = platformQuotas[p.platform];
                      const cd = countdowns[p.platform];
                      return (
                        <div key={p.platform} className="flex-col" style={{ gap: 'var(--space-2)', padding: 'var(--space-2)', background: 'var(--surface-2)', borderRadius: '6px' }}>
                          <div className="form-row" style={{ alignItems: 'center' }}>
                            <label className="form-label" style={{ fontWeight: 600 }}>{platformDisplayName(p.platform)}</label>
                            <label className="toggle-switch">
                              <input type="checkbox" checked={p.enabled} onChange={e => handleTogglePlatform(p.platform, e.target.checked)} />
                              <span className="toggle-slider" />
                            </label>
                            <span className="form-hint">{p.enabled ? t('platformEnabled') : t('platformDisabled')}</span>
                          </div>
                          {q && q.remaining != null && q.limit != null ? (
                            <>
                              <div className="form-row">
                                <label className="form-label">{t('quotaRemaining')}</label>
                                <span style={{
                                  fontWeight: 600,
                                  color: q.remaining <= Math.max(5, Math.floor(q.limit * 0.1))
                                    ? 'var(--danger)'
                                    : q.remaining <= Math.max(10, Math.floor(q.limit * 0.2))
                                      ? 'var(--warning)'
                                      : 'var(--success)',
                                }}>
                                  {q.remaining}/{q.limit}
                                </span>
                              </div>
                              <div className="form-row">
                                <label className="form-label">{t('quotaResetIn')}</label>
                                <span className="text-mono text-xs">
                                  {cd != null && cd > 0
                                    ? `${Math.floor(cd / 60)}m ${cd % 60}s`
                                    : '—'}
                                </span>
                              </div>
                              {q.remaining <= Math.max(5, Math.floor(q.limit * 0.1)) && (
                                <div className="form-hint" style={{ color: 'var(--danger)' }}>{t('quotaLowWarning')}</div>
                              )}
                            </>
                          ) : (
                            <div className="flex-row" style={{ gap: 'var(--space-2)', alignItems: 'center' }}>
                              <span className="form-hint">{t('quotaUnknown')}</span>
                            </div>
                          )}
                          <div className="form-row" style={{ alignItems: 'center' }}>
                            <label className="form-label">{t('platformToken')}</label>
                            <input
                              className="input"
                              type="password"
                              placeholder={tokenStatuses[p.platform] ? '••••••••' : t('platformTokenHint').replace('{platform}', platformDisplayName(p.platform))}
                              value={tokenInputs[p.platform] || ''}
                              onChange={e => setTokenInputs({ ...tokenInputs, [p.platform]: e.target.value })}
                            />
                            <button className="btn btn-sm btn-primary" onClick={() => handleSaveToken(p.platform)} disabled={!tokenInputs[p.platform]}>{t('save')}</button>
                            {tokenStatuses[p.platform] && (
                              <button className="btn btn-sm btn-danger" onClick={() => handleDeleteToken(p.platform)}>{t('delete')}</button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    <button className="btn btn-sm" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</button>
                  </div>
                ) : (
                  <div className="flex-row" style={{ gap: 'var(--space-2)', alignItems: 'center' }}>
                    <span className="form-hint">{t('quotaUnknown')}</span>
                    <button className="btn btn-sm" onClick={fetchPlatformsAndQuotas} disabled={quotaLoading}>{quotaLoading ? t('loading') : t('refresh')}</button>
                  </div>
                )}
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierSaveRequired')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('defaultProxy')}</label>
                  <input className="input" placeholder="http://127.0.0.1:7890" value={settings.default_proxy || ''} onChange={e => setSettings({ ...settings, default_proxy: e.target.value })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('cacheTtl')}</label>
                  <input className="input" type="number" value={settings.cache_ttl_days} onChange={e => setSettings({ ...settings, cache_ttl_days: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('pauseTimeout')}</label>
                  <input className="input" type="number" value={settings.pause_timeout_hours} onChange={e => setSettings({ ...settings, pause_timeout_hours: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('gitPath')}</label>
                  <input className="input" placeholder="(use PATH)" value={settings.git_path || ''} onChange={e => setSettings({ ...settings, git_path: e.target.value })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('schedulerRunning')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={schedulerStatus?.enabled ?? false} onChange={async () => {
                      if (schedulerStatus) {
                        await api.toggleScheduler(!schedulerStatus.enabled);
                        await refreshScheduler();
                      }
                    }} />
                    <span className="toggle-slider" />
                  </label>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('scheduledChecksumAction')}</label>
                  <select className="select" value={settings.scheduled_checksum_action || 'skip_mismatched'} onChange={e => setSettings({ ...settings, scheduled_checksum_action: e.target.value })}>
                    <option value="skip_mismatched">{t('skipMismatched')}</option>
                    <option value="overwrite">{t('overwriteFiles')}</option>
                    <option value="keep_existing">{t('keepExisting')}</option>
                  </select>
                  <span className="form-hint">{t('scheduledChecksumActionHint')}</span>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('diskSpaceThreshold')}</label>
                  <input className="input" type="number" min={1} value={settings.disk_space_threshold_gb ?? 1} onChange={e => setSettings({ ...settings, disk_space_threshold_gb: Number(e.target.value) })} />
                  <span className="form-hint">{t('diskSpaceThresholdHint')}</span>
                </div>
                <div className="form-actions">
                  <button className="btn btn-primary" onClick={handleProgramSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierRestartRequired')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('listenPort')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" type="number" min={1} max={65535} value={settings.listen_port ?? 8080} onChange={e => setSettings({ ...settings, listen_port: Number(e.target.value) })} style={{ width: '120px' }} />
                    <button className="btn btn-primary" onClick={handlePortSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('dataPath')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" value={settings.db_path || ''} onChange={e => setSettings({ ...settings, db_path: e.target.value })} placeholder="(default)" />
                    <button className="btn" onClick={() => setShowDataPathPicker(true)}>{t('browse')}</button>
                    <button className="btn btn-primary" onClick={handleDataPathSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {currentTab === 'docks' && (
            <div>
              {docks.map(dock => (
                <div key={dock.id} className="dock-row">
                  <div className="dock-row-info">
                    <span className="dock-row-name">{dock.name}</span>
                    <span className="dock-row-path">{dock.root_path}</span>
                    <span className="dock-row-path">{dock.naming_strategy}</span>
                  </div>
                  <label className="toggle-switch" title={dock.scheduler_enabled ? t('dockSchedulerEnabled') : t('dockSchedulerDisabled')}>
                    <input type="checkbox" checked={dock.scheduler_enabled} onChange={async () => {
                      try {
                        await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
                        await refresh();
                      } catch (e) {
                        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
                      }
                    }} />
                    <span className="toggle-slider" />
                  </label>
                  <div className="dock-row-actions">
                    <button className="btn btn-sm" onClick={() => handleEditDock(dock)}>{t('edit')}</button>
                    <button className="btn btn-danger btn-sm" onClick={() => setDeleteDockId(dock.id)}>{t('delete')}</button>
                  </div>
                </div>
              ))}
              {docks.length === 0 && (
                <div className="empty-state">
                  <div className="empty-state-title">{t('noDocks')}</div>
                  <div className="empty-state-hint">{t('noDocksHint')}</div>
                </div>
              )}

              <div style={{ marginTop: 'var(--space-5)', paddingTop: 'var(--space-4)', borderTop: '1px solid var(--border)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600 }}>
                  {editingDockId ? t('editDock') : t('addDock')}
                </h4>
                <div className="form-row">
                  <label className="form-label">{t('dockName')}</label>
                  <input className="input" value={dockName} onChange={e => setDockName(e.target.value)} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('rootPath')}</label>
                  <div className="flex-row">
                    <input className="input" value={dockPath} onChange={e => setDockPath(e.target.value)} />
                    <button className="btn" onClick={() => setShowFolderPicker(true)}>...</button>
                  </div>
                  {pathStatus === 'validating' && <span className="form-hint">{t('pathValidating')}</span>}
                  {pathStatus === 'valid' && <span className="form-hint" style={{ color: 'var(--success)' }}>{t('pathAccessible')}</span>}
                  {pathStatus === 'invalid' && <span className="form-hint" style={{ color: 'var(--danger)' }}>{t('pathInvalid')}</span>}
                  {pathStatus === 'drive_not_exist' && <span className="form-hint" style={{ color: 'var(--danger)' }}>{t('pathDriveNotExist')}</span>}
                  {pathStatus === 'non_empty' && <span className="form-hint" style={{ color: 'var(--warning)' }}>{t('directoryNotEmpty')}</span>}
                </div>
                <div className="form-row">
                  <label className="form-label">{t('namingStrategy')}</label>
                  <input className="input" value={dockStrategy} onChange={e => setDockStrategy(e.target.value)} placeholder="{owner}/{repo}/{type}" />
                  <span className="form-hint">{t('namingStrategyHint')}</span>
                  {namingWarnings.length > 0 && namingWarnings.map(v => {
                    if (v === 'separator') return <span key={v} className="form-hint" style={{ color: 'var(--warning)' }}>{t('namingStrategySeparator')}</span>;
                    if (v === 'too_long') return <span key={v} className="form-hint" style={{ color: 'var(--danger)' }}>{t('namingStrategyTooLong')}</span>;
                    return <span key={v} className="form-hint" style={{ color: 'var(--warning)' }}>{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</span>;
                  })}
                  {namingPreview && (
                    <div className="form-hint" style={{ marginTop: 'var(--space-1)' }}>
                      <span style={{ opacity: 0.7 }}>{t('namingStrategyPreview')}: </span>
                      <code style={{ background: 'var(--surface-2)', padding: '2px 6px', borderRadius: '4px', fontSize: 'var(--font-size-sm)' }}>{namingPreview}</code>
                    </div>
                  )}
                </div>
                <div className="form-actions">
                  {editingDockId &&                   <button className="btn" onClick={() => { setEditingDockId(null); setDockName(''); setDockPath(''); setDockStrategy('{owner}/{repo}/{type}'); }}>{t('cancel')}</button>}
                  <button className="btn btn-primary" onClick={handleCreateDock} disabled={!dockName || !dockPath || previewLoading}>
                    {previewLoading ? t('loading') : editingDockId ? (dockPath !== docks.find(d => d.id === editingDockId)?.root_path || dockStrategy !== docks.find(d => d.id === editingDockId)?.naming_strategy ? t('previewChanges') : t('save')) : t('create')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {currentTab === 'appearance' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              <div className="form-row">
                <label className="form-label">{t('theme')}</label>
                <select className="select" value={settings.theme || ''} onChange={e => handleInstantSave('theme', e.target.value || null)}>
                  <option value="">{t('themeSystem')}</option>
                  <option value="light">{t('themeLight')}</option>
                  <option value="dark">{t('themeDark')}</option>
                </select>
              </div>
              <div className="form-row">
                <label className="form-label">{t('language')}</label>
                <select className="select" value={settings.language || 'en'} onChange={e => handleInstantSave('language', e.target.value)}>
                  <option value="en">{t('english')}</option>
                  <option value="zh">{t('chinese')}</option>
                </select>
              </div>
              <div className="form-row">
                <label className="form-label">{t('fontSize')}</label>
                <select className="select" value={settings.font_size || 'medium'} onChange={e => handleInstantSave('font_size', e.target.value)}>
                  <option value="small">{t('fontSizeSmall')}</option>
                  <option value="medium">{t('fontSizeMedium')}</option>
                  <option value="large">{t('fontSizeLarge')}</option>
                </select>
              </div>
            </div>
          )}

          {currentTab === 'advanced' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              <div>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('llmSettings')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('llmApiFormat')}</label>
                  <select className="select" value={settings.llm_api_format || ''} onChange={e => setSettings({ ...settings, llm_api_format: e.target.value || null })}>
                    <option value="">—</option>
                    <option value="openai">OpenAI</option>
                    <option value="anthropic">Anthropic</option>
                  </select>
                  <span className="form-hint">OpenAI / Anthropic</span>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('llmEndpoint')}</label>
                  <input className="input" placeholder="https://api.openai.com/v1" value={settings.llm_endpoint || ''} onChange={e => setSettings({ ...settings, llm_endpoint: e.target.value })} />
                  <span className="form-hint">API request URL</span>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('llmModel')}</label>
                  <input className="input" placeholder="gpt-4o" value={settings.llm_model || ''} onChange={e => setSettings({ ...settings, llm_model: e.target.value })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('llmApiKey')}</label>
                  <input className="input" type="password" placeholder="(optional)" value={settings.llm_api_key || ''} onChange={e => setSettings({ ...settings, llm_api_key: e.target.value })} />
                  <span className="form-hint">Used for AI-assisted exception analysis</span>
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-5)', marginTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('configManagement')}</h4>
                <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                  <button className="btn" onClick={handleExport}>{t('exportConfig')}</button>
                  <input type="file" accept=".json" onChange={handleImport} style={{ display: 'none' }} id="import-config-input" />
                  <button className="btn" onClick={() => document.getElementById('import-config-input')?.click()}>{t('importConfig')}</button>
                </div>
              </div>

              <div className="form-actions">
                <button className="btn btn-primary" onClick={handleAdvancedSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
              </div>
            </div>
          )}

          {currentTab === 'logs' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              <div>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('logPreviewCleanup')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('dock')}</label>
                  <select className="select" value={logFilter.dock_id || ''} onChange={e => setLogFilter({ ...logFilter, dock_id: e.target.value || undefined })}>
                    <option value="">{t('logAllDocks')}</option>
                    {docks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('dateFrom')}</label>
                  <input className="input" type="date" value={logFilter.start_date || ''} onChange={e => setLogFilter({ ...logFilter, start_date: e.target.value || undefined })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('dateTo')}</label>
                  <input className="input" type="date" value={logFilter.end_date || ''} onChange={e => setLogFilter({ ...logFilter, end_date: e.target.value || undefined })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('status')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                    {['success', 'failed', 'cancelled', 'interrupted'].map(s => (
                      <label key={s} className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center' }}>
                        <input type="checkbox" checked={logStatusFilter.includes(s)} onChange={e => {
                          if (e.target.checked) setLogStatusFilter([...logStatusFilter, s]);
                          else setLogStatusFilter(logStatusFilter.filter(v => v !== s));
                        }} />
                        <span>{s === 'success' ? t('statusSuccess') : s === 'failed' ? t('statusFailed') : s === 'cancelled' ? t('statusCancelled') : t('statusInterrupted')}</span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('logSource')}</label>
                  <select className="select" value={logFilter.source || ''} onChange={e => setLogFilter({ ...logFilter, source: e.target.value || undefined })}>
                    <option value="">{t('logAllSources')}</option>
                    <option value="manual">{t('logSourceManual')}</option>
                    <option value="scheduler">{t('logSourceScheduler')}</option>
                  </select>
                </div>
                <div className="form-actions">
                  <button className="btn" disabled={logCleaningUp} onClick={handlePreviewCleanup}>{logCleaningUp ? t('loading') : t('logPreviewCleanup')}</button>
                  <button className="btn btn-danger" disabled={logCleaningUp || !logPreviewResult} onClick={handleConfirmCleanup}>{t('logConfirmCleanup')}</button>
                </div>
                {logPreviewResult !== null && (
                  <div className="form-hint" style={{ color: 'var(--warning)' }}>
                    {t('logWouldDelete').replace('{count}', String(logPreviewResult))}
                  </div>
                )}
              </div>

              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierSaveRequired')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('logAutoCleanupInterval')}</label>
                  <input className="input" type="number" min={60} value={settings.log_auto_cleanup_interval ?? 300} onChange={e => setSettings({ ...settings, log_auto_cleanup_interval: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('logRetentionDays')}</label>
                  <input className="input" type="number" value={settings.log_retention_days ?? 30} onChange={e => setSettings({ ...settings, log_retention_days: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('logRetentionCount')}</label>
                  <input className="input" type="number" value={settings.log_retention_count ?? 1000} onChange={e => setSettings({ ...settings, log_retention_count: Number(e.target.value) })} />
                </div>
                <div className="form-actions">
                  <button className="btn btn-primary" onClick={handleLogSettingsSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {restartCountdown !== null && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 9999,
        }}>
          <div style={{
            background: 'var(--surface-1)', padding: 'var(--space-6)',
            borderRadius: '8px', textAlign: 'center', maxWidth: '400px',
          }}>
            <p style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, marginBottom: 'var(--space-2)' }}>
              {t('restartingIn').replace('{seconds}', String(restartCountdown))}
            </p>
            <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-size-sm)' }}>
              {t('reconnectHint')}
            </p>
          </div>
        </div>
      )}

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
