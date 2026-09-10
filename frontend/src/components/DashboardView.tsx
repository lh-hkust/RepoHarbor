import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { DashboardSummary } from '../domain';

export function DashboardView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t } = useConfig();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);

  const fetchData = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const summary = await api.getDashboardSummary();
      setData(summary);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchData();
    }, 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fetchData();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchData]);

  if (loading) return <div className="loading-spinner">{t('loading')}</div>;
  if (error) return (
    <div className="error-state">
      <p>{t('dashboardError')}</p>
      <button onClick={fetchData}>{t('retry')}</button>
    </div>
  );
  if (!data) return null;

  return (
    <div className="dashboard-view">
      <div className="dashboard-header">
        <h1>{t('dashboardTitle')}</h1>
        <button onClick={fetchData} className="refresh-btn">↻</button>
      </div>

      <div className="status-cards">
        <div className="status-card" onClick={() => navigate('/repositories?filter=failed')}>
          <span className="status-number failed">{data.status_counts.failed}</span>
          <span className="status-label">{t('dashboardFailed')}</span>
        </div>
        <div className="status-card">
          <span className="status-number">{data.status_counts.total}</span>
          <span className="status-label">{t('dashboardTotal')}</span>
        </div>
        <div className="status-card">
          <span className="status-number success">{data.status_counts.success}</span>
          <span className="status-label">{t('dashboardSuccess')}</span>
        </div>
        <div className="status-card">
          <span className="status-number">{data.status_counts.in_progress}</span>
          <span className="status-label">{t('dashboardInProgress')}</span>
        </div>
      </div>

      <div className="recent-tasks">
        <h2>{t('dashboardRecentTasks')}</h2>
        {data.recent_tasks.length === 0 ? (
          <p className="empty-state">{t('dashboardNoTasks')}</p>
        ) : (
          <ul>
            {data.recent_tasks.map(task => (
              <li key={task.task_id} onClick={() => navigate(`/tasks?task_id=${task.task_id}`)}>
                <span className={`task-status ${task.status}`}>{task.status}</span>
                <span className="task-repo">{task.repo_name}</span>
                <span className="task-time">{task.executed_at}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="storage-overview" onClick={() => navigate('/storage-stats')}>
        <h2>{t('dashboardStorage')}</h2>
        {data.storage_summary.total_size === 0 ? (
          <p className="empty-state">{t('dashboardNoStorage')}</p>
        ) : (
          <div>
            <span className="total-size">{formatSize(data.storage_summary.total_size)}</span>
            {data.storage_summary.per_platform.map(p => (
              <div key={p.platform} className="platform-bar">
                <span>{p.platform}</span>
                <div className="bar"><div className="bar-fill" style={{ width: `${p.percentage}%` }} /></div>
                <span>{p.percentage.toFixed(1)}%</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="quick-actions">
        <button onClick={() => onToast({ message: 'TODO: open add sync modal', type: 'success' })}>{t('dashboardAddSync')}</button>
        <button onClick={() => navigate('/tasks')}>{t('dashboardSyncAll')}</button>
        <button onClick={() => navigate('/tasks')}>{t('dashboardViewTasks')}</button>
      </div>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}
