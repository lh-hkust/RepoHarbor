import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncTask, SyncItem } from '../domain';

export function TaskHistoryView() {
  const { t, repositories } = useConfig();
  const [tasks, setTasks] = useState<(SyncTask & { repo_name?: string; item_type?: string; branch?: string })[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadAllTasks();
  }, []);

  const loadAllTasks = async () => {
    setLoading(true);
    try {
      const allSyncItems: SyncItem[] = await api.listSyncItems();
      const repoMap = new Map(repositories.map(r => [r.id, `${r.owner}/${r.repo}`]));
      const allTasks: (SyncTask & { repo_name?: string; item_type?: string; branch?: string })[] = [];
      for (const item of allSyncItems) {
        const itemTasks = await api.listSyncTasks(item.id, 50);
        for (const task of itemTasks) {
          allTasks.push({
            ...task,
            repo_name: repoMap.get(item.repo_id),
            item_type: item.item_type,
            branch: item.branch,
          });
        }
      }
      allTasks.sort((a, b) => new Date(b.started_at).getTime() - new Date(a.started_at).getTime());
      setTasks(allTasks);
    } catch {
      setTasks([]);
    }
    setLoading(false);
  };

  const filtered = statusFilter ? tasks.filter(t => t.status === statusFilter) : tasks;

  return (
    <>
      <div className="main-header">
        <span className="main-header-title">{t('navTasks')}</span>
        <div className="main-header-actions">
          <select className="select" style={{ width: 'auto' }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">{t('allStatuses')}</option>
            <option value="success">{t('statusSuccess')}</option>
            <option value="failed">{t('statusFailed')}</option>
            <option value="pending">{t('statusPending')}</option>
          </select>
        </div>
      </div>

      <div className="main-body">
        {loading ? (
          <div className="empty-state"><div className="empty-state-hint">Loading...</div></div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">{t('noTasks')}</div>
          </div>
        ) : (
          <table className="task-table">
            <thead>
              <tr>
                <th>{t('status')}</th>
                <th>{t('repo')}</th>
                <th>{t('type')}</th>
                <th>{t('startedAt')}</th>
                <th>{t('finishedAt')}</th>
                <th>+</th>
                <th>~</th>
                <th>-</th>
                <th>{t('errorMessage')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(task => (
                <tr key={task.id}>
                  <td>
                    <span className="flex-row gap-1">
                      <span className={`status-dot ${task.status === 'success' ? 'success' : task.status === 'failed' ? 'failed' : 'pending'}`} />
                      {task.status}
                    </span>
                  </td>
                  <td className="text-xs">{task.repo_name || '—'}</td>
                  <td>
                    <span className={`badge ${task.item_type === 'release' ? 'badge-warning' : 'badge-accent'}`}>
                      {task.item_type === 'release' ? t('releases') : t('source')}
                    </span>
                    {task.branch && <span className="text-xs text-mono" style={{ marginLeft: '4px' }}>{task.branch}</span>}
                  </td>
                  <td className="text-mono text-xs">{new Date(task.started_at).toLocaleString()}</td>
                  <td className="text-mono text-xs">{task.finished_at ? new Date(task.finished_at).toLocaleString() : '—'}</td>
                  <td className="task-stat task-stat-add">{task.files_added > 0 ? `+${task.files_added}` : '—'}</td>
                  <td className="task-stat task-stat-mod">{task.files_modified > 0 ? `~${task.files_modified}` : '—'}</td>
                  <td className="task-stat task-stat-del">{task.files_deleted > 0 ? `-${task.files_deleted}` : '—'}</td>
                  <td className="text-xs text-tertiary" style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {task.error_message || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
