import { NavLink, useLocation } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

export function Sidebar() {
  const { t, lang, setLang, settings, docks, refresh, schedulerStatus, refreshScheduler } = useConfig();
  const location = useLocation();
  const isReposRoute = location.pathname.startsWith('/repositories');

  const toggleTheme = async () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    await api.updateSettings({ theme: next });
  };

  const handleToggleScheduler = async () => {
    if (!schedulerStatus) return;
    try {
      await api.toggleScheduler(!schedulerStatus.enabled);
      await refreshScheduler();
    } catch {}
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.currentTarget.classList.add('drag-over');
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.currentTarget.classList.remove('drag-over');
  };

  const handleDrop = async (e: React.DragEvent, dockId: string) => {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over');
    const repoId = e.dataTransfer.getData('text/repo-id');
    if (!repoId) return;
    try {
      const allItems = await api.listSyncItems({ repo_id: repoId });
      for (const item of allItems) {
        if (item.dock_id !== dockId) {
          await api.moveSyncItem(item.id, dockId, false);
        }
      }
      await refresh();
    } catch {
      // ignore
    }
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <div className="flex-col" style={{ gap: '0' }}>
          <span className="sidebar-logo">{t('appName')}</span>
          <span className="sidebar-tagline">{t('appTagline')}</span>
        </div>
      </div>

      <nav className="sidebar-nav">
        <NavLink to="/dashboard" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 0a8 8 0 100 16A8 8 0 008 0zM3.5 8a4.5 4.5 0 118 0 4.5 4.5 0 01-8 0z" />
          </svg>
          {t('navDashboard')}
        </NavLink>
        <NavLink to="/repositories" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M2 2.5A2.5 2.5 0 014.5 0h7A2.5 2.5 0 0114 2.5v11.25a.75.75 0 01-1.05.68L8 12.5l-4.95 1.93A.75.75 0 012 13.75V2.5z" />
          </svg>
          {t('navRepositories')}
        </NavLink>
        <NavLink to="/tasks" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M1.5 8a6.5 6.5 0 1113 0 6.5 6.5 0 01-13 0zM8 3a5 5 0 100 10A5 5 0 008 3z" />
            <path d="M7.25 1.5h1.5v3h-1.5v-3zM7.25 11.5h1.5v3h-1.5v-3zM1.5 7.25h3v1.5h-3v-1.5zM11.5 7.25h3v1.5h-3v-1.5z" />
          </svg>
          {t('navTasks')}
        </NavLink>
        <NavLink to="/settings" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 4.754a3.246 3.246 0 100 6.492 3.246 3.246 0 000-6.492zM5.754 8a2.246 2.246 0 114.492 0 2.246 2.246 0 01-4.492 0z" />
            <path d="M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 01-1.255.52l-.292-.16c-1.64-.892-3.43.902-2.54 2.541l.159.292a.873.873 0 01-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 01.52 1.255l-.16.292c-.892 1.64.902 3.43 2.541 2.54l.292-.159a.873.873 0 011.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 011.255-.52l.292.16c1.64.892 3.43-.902 2.54-2.541l-.159-.292a.873.873 0 01.52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 01-.52-1.255l.16-.292c.892-1.64-.902-3.43-2.541-2.54l-.292.159a.873.873 0 01-1.255-.52l-.094-.319z" />
          </svg>
          {t('navSettings')}
        </NavLink>
        <NavLink to="/storage-stats" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M1 3.5A1.5 1.5 0 012.5 2h11A1.5 1.5 0 0115 3.5v9a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9zm1.5 0v9h11v-9h-11zM3 5h3v3H3V5zm0 4h3v3H3V9zm4 0h6v3H7V9zm0-4h6v3H7V5z" />
          </svg>
          {t('navStorageStats')}
        </NavLink>

        {isReposRoute && docks.length > 0 && (
          <div className="sidebar-docks">
            <div className="sidebar-docks-title">{t('docksSection')}</div>
            {docks.map(d => (
              <button
                key={d.id}
                type="button"
                className="dock-drop-zone nav-item"
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={e => handleDrop(e, d.id)}
              >
                {d.name}
              </button>
            ))}
          </div>
        )}
      </nav>

      <div className="sidebar-footer">
        {schedulerStatus && (
          <button className="nav-item" style={{ padding: '4px 8px', fontSize: 'var(--font-size-xs)', gap: 'var(--space-1)' }} onClick={handleToggleScheduler} title={schedulerStatus.enabled ? t('schedulerRunning') : t('schedulerPaused')}>
            <span className={`status-dot ${schedulerStatus.enabled ? 'success' : ''}`} style={{ width: '8px', height: '8px', minWidth: '8px' }} />
            <span>{t('schedulerItemsScheduled').replace('{count}', String(schedulerStatus.items_with_schedule))}</span>
          </button>
        )}
        <button className="lang-toggle" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')} title={lang === 'en' ? t('switchToChinese') : t('switchToEnglish')}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" style={{ flexShrink: 0 }}>
            <path d="M8 0a8 8 0 100 16A8 8 0 008 0zM1.5 8a6.5 6.5 0 1113 0 6.5 6.5 0 01-13 0z" />
            <path d="M8 1.5c-1.7 0-3.2 2.3-3.5 5.5h7C11.2 3.8 9.7 1.5 8 1.5zm-3.5 7c.3 3.2 1.8 5.5 3.5 5.5s3.2-2.3 3.5-5.5h-7z" />
            <path d="M1.5 8h13M8 1.5v13" fill="none" stroke="currentColor" strokeWidth="1" />
          </svg>
          {lang === 'en' ? '中' : 'EN'}
        </button>
        <button className="theme-toggle" onClick={toggleTheme} title={t('theme')}>
          {settings?.theme === 'dark' || (!settings?.theme && window.matchMedia('(prefers-color-scheme: dark)').matches) ? '☀' : '☾'}
        </button>
      </div>
    </aside>
  );
}
