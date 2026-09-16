import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { SyncTask } from '../domain';
import { StatusCell } from './StatusCell';
import { FileChangesCell } from './FileChangesCell';
import { ErrorCell } from './ErrorCell';
import { SortableHeader } from './SortableHeader';
import { ConfigSnapshotCell } from './ConfigSnapshotCell';

const ERROR_CATEGORIES = ['', 'network', 'auth', 'not_found', 'git_error', 'api_rate_limit', 'disk_space', 'unknown'] as const;

export function TaskHistoryView() {
  const { t } = useConfig();
  const [searchParams] = useSearchParams();
  const taskId = searchParams.get('task_id');
  const [tasks, setTasks] = useState<SyncTask[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    setError(null);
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setTasks([]);
      setTotal(0);
    }
    setLoading(false);
  };

  useEffect(() => { loadTasks(0); }, [statusFilter, errorCategoryFilter, dateFrom, dateTo, sortBy, sortDir]);

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
  };

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <div>
      <h2>{t('taskHistory')}</h2>

      <div style={{ marginBottom: 'var(--space-3)', display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
        <div className="flex-row gap-2" style={{ flexWrap: 'wrap' }}>
          <label className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center' }}>
            <span className="text-sm text-secondary">{t('status')}</span>
            <select className="select" style={{ width: 'auto' }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('allStatuses')}</option>
              <option value="success">{t('statusSuccess')}</option>
              <option value="failed">{t('statusFailed')}</option>
              <option value="running">{t('statusRunning')}</option>
              <option value="pending">{t('statusPending')}</option>
              <option value="cancelled">{t('statusCancelled')}</option>
              <option value="interrupted">{t('statusInterrupted')}</option>
            </select>
          </label>
          <label className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center' }}>
            <span className="text-sm text-secondary">{t('errorCategory')}</span>
            <select className="select" style={{ width: 'auto' }} value={errorCategoryFilter} onChange={(e) => setErrorCategoryFilter(e.target.value)}>
              <option value="">{t('allErrorCategories')}</option>
              {ERROR_CATEGORIES.filter(c => c).map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        </div>
        <div className="flex-row" style={{ gap: 'var(--space-2)', alignItems: 'center' }}>
          <label className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center' }}>
            <span className="text-sm text-secondary">{t('dateFrom')}</span>
            <input className="input" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} style={{ width: 'auto' }} />
          </label>
          <label className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center' }}>
            <span className="text-sm text-secondary">{t('dateTo')}</span>
            <input className="input" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} style={{ width: 'auto' }} />
          </label>
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button className="btn btn-sm" onClick={() => loadTasks(0)}>{t('retry')}</button>
        </div>
      )}

      {loading ? (
        <div className="ss-skeleton" style={{ height: '200px' }} />
      ) : tasks.length === 0 ? (
        <div className="empty-state">{t('noTasks')}</div>
      ) : (
        <table className="task-table">
          <thead>
            <tr>
              <SortableHeader label={t('status')} field="status" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
              <SortableHeader label={t('repoName')} field="repo_name" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
              <SortableHeader label={t('source')} field="source" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
              <th>{t('fileChanges')}</th>
              <th>{t('error')}</th>
              <th>{t('config')}</th>
              <SortableHeader label={t('startedAt')} field="started_at" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id} className={taskId === task.id ? 'highlighted' : ''}>
                <td><StatusCell status={task.status} /></td>
                <td>{task.repo_name || '—'}</td>
                <td>{task.source || t('manual')}</td>
                <td><FileChangesCell added={task.files_added} modified={task.files_modified} deleted={task.files_deleted} /></td>
                <td><ErrorCell message={task.error_message} category={task.error_category} /></td>
                <td><ConfigSnapshotCell snapshot={task.runtime_config_snapshot} /></td>
                <td className="text-xs text-secondary">{task.started_at.replace('T', ' ').slice(0, 19)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {total > limit && (
        <div className="flex-row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
          <button className="btn btn-sm" disabled={offset === 0} onClick={() => loadTasks(offset - limit)}>
            {t('prevPage')}
          </button>
          <span className="text-xs text-secondary">
            {t('pageInfo').replace('{current}', String(currentPage)).replace('{total}', String(totalPages))}
          </span>
          <button className="btn btn-sm" disabled={offset + limit >= total} onClick={() => loadTasks(offset + limit)}>
            {t('nextPage')}
          </button>
        </div>
      )}
    </div>
  );
}
