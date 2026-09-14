import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { SyncTask, RuntimeConfigSnapshot } from '../domain';
import { InteractivePath } from './InteractivePath';

const ERROR_CATEGORIES = ['', 'network', 'auth', 'not_found', 'git_error', 'api_rate_limit', 'unknown'] as const;

export function TaskHistoryView() {
  const { t } = useConfig();
  const [searchParams] = useSearchParams();
  const taskId = searchParams.get('task_id');
  const [tasks, setTasks] = useState<SyncTask[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [errorCategoryFilter, setErrorCategoryFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('started_at');
  const [sortDir, setSortDir] = useState('desc');
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const loadTasks = async (newOffset = 0) => {
    setLoading(true);
    try {
      const res = await api.listTasksFiltered({
        status: statusFilter || undefined,
        error_category: errorCategoryFilter || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
        limit,
        offset: newOffset,
      });
      setTasks(res.tasks);
      setTotal(res.total);
      setOffset(newOffset);
    } catch {
      setTasks([]);
      setTotal(0);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadTasks(0);
  }, [statusFilter, errorCategoryFilter, dateFrom, dateTo, sortBy, sortDir]);

  useEffect(() => {
    if (taskId) {
      const el = document.getElementById(`task-${taskId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [taskId, tasks]);

  const from = offset + 1;
  const to = Math.min(offset + limit, total);

  const errorCategoryLabel = (cat: string) => {
    const map: Record<string, string> = {
      network: t('network'),
      auth: t('auth'),
      not_found: t('notFound'),
      git_error: t('gitError'),
      api_rate_limit: t('apiRateLimit'),
      unknown: t('unknown'),
    };
    return map[cat] || cat;
  };

  const parseRuntimeConfigSnapshot = (snapshot: string | null): RuntimeConfigSnapshot | null => {
    if (!snapshot) return null;
    try { return JSON.parse(snapshot) as RuntimeConfigSnapshot; } catch { return null; }
  };

  return (
    <>
      <div className="main-header">
        <span className="main-header-title">{t('taskHistory')}</span>
        <div className="main-header-actions" style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="select" style={{ width: 'auto' }} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">{t('allStatuses')}</option>
            <option value="success">{t('statusSuccess')}</option>
            <option value="failed">{t('statusFailed')}</option>
            <option value="running">{t('statusRunning')}</option>
          </select>
          <select className="select" style={{ width: 'auto' }} value={errorCategoryFilter} onChange={e => setErrorCategoryFilter(e.target.value)}>
            <option value="">{t('allCategories')}</option>
            {ERROR_CATEGORIES.filter(c => c).map(c => (
              <option key={c} value={c}>{errorCategoryLabel(c)}</option>
            ))}
          </select>
          <input type="date" className="input" style={{ width: 'auto' }} value={dateFrom} onChange={e => setDateFrom(e.target.value)} placeholder={t('dateFrom')} />
          <input type="date" className="input" style={{ width: 'auto' }} value={dateTo} onChange={e => setDateTo(e.target.value)} placeholder={t('dateTo')} />
          <select className="select" style={{ width: 'auto' }} value={sortBy} onChange={e => setSortBy(e.target.value)}>
            <option value="started_at">{t('startedAt')}</option>
            <option value="status">{t('status')}</option>
            <option value="repo_name">{t('repository')}</option>
          </select>
          <select className="select" style={{ width: 'auto' }} value={sortDir} onChange={e => setSortDir(e.target.value)}>
            <option value="desc">{t('descending')}</option>
            <option value="asc">{t('ascending')}</option>
          </select>
        </div>
      </div>

      <div className="main-body">
        {loading ? (
          <div className="empty-state"><div className="empty-state-hint">{t('loading')}</div></div>
        ) : tasks.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">{t('noTasks')}</div>
          </div>
        ) : (
          <>
            <table className="task-table">
              <thead>
                <tr>
                  <th>{t('status')}</th>
                  <th>{t('startedAt')}</th>
                  <th>{t('finishedAt')}</th>
                  <th>{t('duration')}</th>
                  <th>+</th>
                  <th>~</th>
                  <th>-</th>
                  <th>{t('errorCategory')}</th>
                  <th>{t('errorMessage')}</th>
                  <th>{t('dockSnapshot')}</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map(task => (
                  <tr key={task.id} id={`task-${task.id}`}>
                    <td>
                      <span className="flex-row gap-1">
                        <span className={`status-dot ${task.status === 'success' ? 'success' : task.status === 'failed' ? 'failed' : task.status === 'running' ? 'pending' : 'pending'}`} />
                        {task.status}
                      </span>
                    </td>
                    <td className="text-mono text-xs">{new Date(task.started_at).toLocaleString()}</td>
                    <td className="text-mono text-xs">{task.finished_at ? new Date(task.finished_at).toLocaleString() : '—'}</td>
                    <td className="text-mono text-xs">
                      {task.status === 'running' || !task.finished_at
                        ? t('running')
                        : (() => {
                            const ms = new Date(task.finished_at!).getTime() - new Date(task.started_at).getTime();
                            const secs = Math.floor(ms / 1000);
                            if (secs < 60) return `${secs}s`;
                            const mins = Math.floor(secs / 60);
                            const remSecs = secs % 60;
                            if (mins < 60) return `${mins}m ${remSecs}s`;
                            const hrs = Math.floor(mins / 60);
                            const remMins = mins % 60;
                            return `${hrs}h ${remMins}m`;
                          })()
                      }
                    </td>
                    <td className="task-stat task-stat-add">{task.files_added > 0 ? `+${task.files_added}` : '—'}</td>
                    <td className="task-stat task-stat-mod">{task.files_modified > 0 ? `~${task.files_modified}` : '—'}</td>
                    <td className="task-stat task-stat-del">{task.files_deleted > 0 ? `-${task.files_deleted}` : '—'}</td>
                    <td>
                      {task.error_category ? (
                        <span className="badge badge-warning">{errorCategoryLabel(task.error_category)}</span>
                      ) : '—'}
                    </td>
                    <td className="text-xs text-tertiary" style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {task.error_message
                        ? task.error_category === 'api_rate_limit'
                          ? `${task.error_message}（${t('quotaRecoveryNote')}）`
                          : task.error_message
                        : '—'}
                    </td>
                    <td className="text-xs text-tertiary">
                      {(() => {
                        const snap = parseRuntimeConfigSnapshot(task.runtime_config_snapshot);
                        if (!snap) return t('pathMayDiffer');
                        return <InteractivePath path={snap.root_path} />;
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex-row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 'var(--space-3)' }}>
              <span className="text-xs text-secondary">
                {t('showingRange').replace('{from}', String(from)).replace('{to}', String(to)).replace('{total}', String(total))}
              </span>
              <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                <button className="btn btn-sm" disabled={offset === 0} onClick={() => loadTasks(offset - limit)}>{t('wizardBack')}</button>
                <button className="btn btn-sm" disabled={offset + limit >= total} onClick={() => loadTasks(offset + limit)}>{t('wizardNext')}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}