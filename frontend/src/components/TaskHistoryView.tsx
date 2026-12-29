import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import { Box, Typography, MenuItem, Button, Alert, CircularProgress, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Link, Chip, IconButton } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import StopCircleOutlined from '@mui/icons-material/StopCircleOutlined';
import CancelOutlined from '@mui/icons-material/CancelOutlined';
import ReplayOutlined from '@mui/icons-material/ReplayOutlined';
import { EmptyState, FilterSelect, DateRangeFilter } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageHeader } from './shared/PageHeader';
import { PageContainer } from './shared/PageContainer';
import { api, isNotFoundError } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { useUrlState } from '../hooks/useUrlState';
import type { SyncTask } from '../domain';
import { StatusCell } from './StatusCell';
import { FileChangesCell } from './FileChangesCell';
import { ErrorCell } from './ErrorCell';
import { SortableHeader } from './SortableHeader';
import { ConfigSnapshotCell } from './ConfigSnapshotCell';
import { logger } from '../utils/logger';
import { formatDateTime } from '../utils/formatDateTime';

const ERROR_CATEGORIES = ['', 'network', 'auth', 'not_found', 'git_error', 'api_rate_limit', 'disk_space', 'checksum_mismatch', 'unknown'] as const;

// CSV full-export safety cap (US-31/FB-36): paginate the current filter for
// at most 250 pages of 20 rows (5000 rows) and report the truncation
// honestly instead of silently writing a partial file.
const EXPORT_MAX_PAGES = 250;
const EXPORT_MAX_ROWS = 5000;

/** Truncates a task id for the locate chip label (uuids stay readable). */
function shortenTaskId(taskId: string): string {
  return taskId.length > 12 ? `${taskId.slice(0, 12)}…` : taskId;
}

// H22: URL-synced task filter defaults. The status key keeps the legacy
// `filter` name so existing /tasks?filter=… deep links keep working;
// `repo`/`dock` are new keys.
const TASK_FILTER_DEFAULTS: { filter: string; repo: string; dock: string } = { filter: '', repo: '', dock: '' };

function escapeCsvValue(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function getExportTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function exportToCsv(tasks: SyncTask[], filename: string) {
  const headers = [
    'Task ID', 'Status', 'Dock Name', 'Repo URL', 'Item Type', 'Branch',
    'Started At', 'Finished At', 'Duration (seconds)', 'Error Message', 'Error Category',
  ];
  const rows = tasks.map((task) => {
    let itemType = '';
    let branch = '';
    if (task.runtime_config_snapshot) {
      try {
        const snapshot = JSON.parse(task.runtime_config_snapshot);
        itemType = snapshot.item_type ?? '';
        branch = snapshot.branch ?? '';
      } catch (e) {
        logger.error('task history: config snapshot parse failed:', e);
      }
    }
    let duration = '';
    if (task.finished_at) {
      const diff = (new Date(task.finished_at).getTime() - new Date(task.started_at).getTime()) / 1000;
      if (!isNaN(diff)) duration = String(diff);
    }
    return [
      task.id,
      task.status,
      task.dock_id ?? '',
      task.repo_name ?? '',
      itemType,
      branch,
      task.started_at,
      task.finished_at ?? '',
      duration,
      task.error_message ?? '',
      task.error_category ?? '',
    ].map(escapeCsvValue).join(',');
  });
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getTaskType(snapshot: string | null): string {
  if (!snapshot) return 'sync';
  try {
    const parsed = JSON.parse(snapshot);
    return parsed.item_type === 'release' ? 'migrate' : 'sync';
  } catch {
    return 'sync';
  }
}

function getTaskTypeLabel(type: string, t: (key: never) => string): string {
  switch (type) {
    case 'migrate': return t('taskTypeMigrate' as never);
    default: return t('taskTypeSync' as never);
  }
}

function getTaskTypeColor(type: string): 'primary' | 'secondary' {
  switch (type) {
    case 'migrate': return 'secondary';
    default: return 'primary';
  }
}

export function TaskHistoryView({ onToast }: { onToast: (toast: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, docks, repositories } = useConfig();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const taskId = searchParams.get('task_id');
  const [tasks, setTasks] = useState<SyncTask[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // H22: status/repo/dock filters sync to the URL (shareable views, and
  // back/forward or a shared link re-applies them). The status key stays
  // `filter` for legacy deep links; the "all" options use '' so their params
  // are removed. task_id keeps its own direct searchParams handling (H17a).
  const [urlFilters, setUrlFilters] = useUrlState(TASK_FILTER_DEFAULTS);
  const statusFilter = urlFilters.filter;
  const repoFilter = urlFilters.repo;
  const dockFilter = urlFilters.dock;
  const [errorCategoryFilter, setErrorCategoryFilter] = useState('');
  const [taskTypeFilter, setTaskTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('started_at');
  const [sortDir, setSortDir] = useState('desc');
  const [offset, setOffset] = useState(0);
  const limit = 20;
  const [cancellingTaskId, setCancellingTaskId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  // H17b: retry busy guard (same pattern as cancellingTaskId) and the set of
  // sync items whose retry lookup proved them deleted — the row keeps its
  // history entry but says the item no longer exists instead of offering a
  // retry that can never work.
  const [retryingTaskId, setRetryingTaskId] = useState<string | null>(null);
  const [deletedItemIds, setDeletedItemIds] = useState<Set<string>>(new Set());
  // Holds the offset the list is currently showing, so the retry hook's
  // refreshFn reloads the same page without a stale closure over state.
  const offsetRef = useRef(0);

  const loadTasks = useCallback(async (newOffset = 0) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listTasksFiltered({
        repo_id: repoFilter || undefined,
        dock_id: dockFilter || undefined,
        status: statusFilter || undefined,
        error_category: errorCategoryFilter || undefined,
        task_type: taskTypeFilter || undefined,
        task_id: taskId || undefined,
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
      offsetRef.current = newOffset;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setTasks([]);
      setTotal(0);
    }
    setLoading(false);
  }, [repoFilter, dockFilter, statusFilter, errorCategoryFilter, taskTypeFilter, dateFrom, dateTo, sortBy, sortDir, taskId]);

  useEffect(() => { loadTasks(0); }, [loadTasks]);

  // H17b (ER-30): one-click retry for failed/interrupted rows. The row knows
  // only its sync_item_id, so fetch the full SyncItem first and hand it to the
  // existing sync machinery (preview → autoExecute → terminal toast), which
  // also refreshes this list through refreshFn when the new task settles. A
  // 404 means the sync item was deleted: mark the row and stop offering retry.
  const { registerActiveTask, unregisterActiveTask, onOperationProgress, onOperationCompleted, acquirePollSlot, releasePollSlot } = useNotifications();

  const refreshTaskList = useCallback(() => loadTasks(offsetRef.current), [loadTasks]);

  const { handleSync } = useSyncItemOperations({
    refreshFn: refreshTaskList,
    onToast,
    // This page tracks task rows, not sync item state; the hook only uses the
    // callback to flip item badges between sync phases, so a no-op keeps the
    // history view free of item-state bookkeeping.
    updateSyncItemState: () => {},
    t,
    docks,
    registerActiveTask,
    unregisterActiveTask,
    onOperationProgress,
    onOperationCompleted,
    acquirePollSlot,
    releasePollSlot,
  });

  const handleRetryTask = async (task: SyncTask) => {
    setRetryingTaskId(task.id);
    try {
      const item = await api.getSyncItem(task.sync_item_id);
      await handleSync(item, undefined, { autoExecute: true });
    } catch (e) {
      if (isNotFoundError(e)) {
        setDeletedItemIds(prev => new Set(prev).add(task.sync_item_id));
      } else {
        logger.error('task history: failed to fetch sync item for retry:', e);
        onToast({ message: t('loadFailed'), type: 'error' });
      }
    } finally {
      setRetryingTaskId(null);
    }
  };

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
  };

  // US-24: one-click cancel for a running task without leaving the page. A
  // 404 means the task settled between render and click — warn and refresh.
  const handleCancelTask = async (id: string) => {
    setCancellingTaskId(id);
    try {
      await api.cancelTask(id);
      onToast({ message: t('taskCancelRequestedToast'), type: 'info' });
    } catch (e) {
      if (isNotFoundError(e)) {
        onToast({ message: t('taskCancelEndedToast'), type: 'warning' });
      } else {
        logger.error('task history: failed to cancel task:', e);
        onToast({ message: t('taskCancelFailedToast'), type: 'error' });
      }
    } finally {
      setCancellingTaskId(null);
      await loadTasks(offset);
    }
  };

  // US-24a: clear the task_id deep link; the list then falls back to the
  // unscoped query because taskId is a loadTasks dependency.
  const handleClearTaskId = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('task_id');
    setSearchParams(next);
  };

  // US-31/FB-36: export every row of the current filter by paginating until
  // the reported total is reached or the safety cap hits. Any failed page
  // aborts the whole export so no partial CSV is written.
  const handleExportAll = async () => {
    setExporting(true);
    try {
      const allRows: SyncTask[] = [];
      let truncated = false;
      for (let page = 0; page < EXPORT_MAX_PAGES; page += 1) {
        const res = await api.listTasksFiltered({
          repo_id: repoFilter || undefined,
          dock_id: dockFilter || undefined,
          status: statusFilter || undefined,
          error_category: errorCategoryFilter || undefined,
          task_type: taskTypeFilter || undefined,
          task_id: taskId || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          sort_by: sortBy,
          sort_dir: sortDir,
          limit,
          offset: page * limit,
        });
        allRows.push(...res.tasks);
        if (allRows.length >= res.total) break;
        // Total drifted below the fetched rows (rows changed mid-export):
        // everything currently available has been collected.
        if (res.tasks.length === 0) break;
        if (page + 1 === EXPORT_MAX_PAGES || allRows.length >= EXPORT_MAX_ROWS) {
          truncated = true;
          break;
        }
      }
      exportToCsv(allRows, `sync-tasks-${getExportTimestamp()}.csv`);
      if (truncated) {
        onToast({ message: t('taskExportTruncatedToast').replace('{count}', String(allRows.length)), type: 'warning' });
      } else {
        onToast({ message: t('taskExportCompleteToast').replace('{count}', String(allRows.length)), type: 'success' });
      }
    } catch (e) {
      logger.error('task history: full csv export failed:', e);
      onToast({ message: t('taskExportFailedToast'), type: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const hasActiveFilters = Boolean(
    repoFilter || dockFilter || statusFilter || errorCategoryFilter || taskTypeFilter || dateFrom || dateTo,
  );

  // D-18: clear every filter on this page in one action, mirroring the
  // RepoTable "clear filters" affordance.
  const handleClearFilters = useCallback(() => {
    setUrlFilters({ filter: '', repo: '', dock: '' });
    setErrorCategoryFilter('');
    setTaskTypeFilter('');
    setDateFrom('');
    setDateTo('');
  }, [setUrlFilters]);

  const totalPages = Math.ceil(total / limit);
  const currentPage = Math.floor(offset / limit) + 1;

  return (
    <PageContainer>
      <Breadcrumbs items={[{ label: t('breadcrumbDashboard'), href: '/dashboard' }, { label: t('navTaskHistory') }]} sx={{ mb: 2 }} />
      <PageHeader
        title={t('taskHistory')}
        actions={
          <Button
            variant="outlined"
            size="small"
            startIcon={exporting ? <CircularProgress size={16} /> : <DownloadIcon />}
            disabled={tasks.length === 0 || exporting}
            onClick={handleExportAll}
          >
            {t('taskExportCsv')}
          </Button>
        }
      />

      <Box sx={{ display: 'flex', gap: 1, mb: 2, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <FilterSelect
          label={t('filterByRepo')}
          value={repoFilter}
          onChange={(v) => setUrlFilters({ repo: v })}
          minWidth={180}
          ariaLabel={t('filterByRepo')}
        >
          <MenuItem value="">{t('allRepositories')}</MenuItem>
          {repositories.map(r => (
            <MenuItem key={r.id} value={r.id}>{`${r.owner}/${r.repo}`}</MenuItem>
          ))}
        </FilterSelect>
        <FilterSelect
          label={t('filterByDock')}
          value={dockFilter}
          onChange={(v) => setUrlFilters({ dock: v })}
          minWidth={140}
          ariaLabel={t('filterByDock')}
        >
          <MenuItem value="">{t('allDocks')}</MenuItem>
          {docks.map(d => (
            <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
          ))}
        </FilterSelect>
        <FilterSelect
          label={t('status')}
          value={statusFilter}
          onChange={(v) => setUrlFilters({ filter: v })}
          minWidth={120}
          ariaLabel={t('status')}
        >
          <MenuItem value="">{t('allStatuses')}</MenuItem>
          <MenuItem value="success">{t('statusSuccess')}</MenuItem>
          <MenuItem value="failed">{t('statusFailed')}</MenuItem>
          <MenuItem value="running">{t('statusRunning')}</MenuItem>
          <MenuItem value="pending">{t('statusPending')}</MenuItem>
          <MenuItem value="awaiting_confirmation">{t('statusAwaitingConfirmation')}</MenuItem>
          <MenuItem value="partial">{t('statusPartial')}</MenuItem>
          <MenuItem value="cancelled">{t('statusCancelled')}</MenuItem>
          <MenuItem value="interrupted">{t('statusInterrupted')}</MenuItem>
        </FilterSelect>
        <FilterSelect
          label={t('errorCategory')}
          value={errorCategoryFilter}
          onChange={setErrorCategoryFilter}
          minWidth={120}
          ariaLabel={t('errorCategory')}
        >
          <MenuItem value="">{t('allErrorCategories')}</MenuItem>
          {ERROR_CATEGORIES.filter(c => c).map(c => <MenuItem key={c} value={c}>{c}</MenuItem>)}
        </FilterSelect>
        <FilterSelect
          label={t('taskTypeColumn')}
          value={taskTypeFilter}
          onChange={setTaskTypeFilter}
          minWidth={120}
          ariaLabel={t('taskTypeColumn')}
        >
          <MenuItem value="">{t('allTaskTypes')}</MenuItem>
          <MenuItem value="sync">{t('taskTypeSync')}</MenuItem>
          <MenuItem value="migrate">{t('taskTypeMigrate')}</MenuItem>
        </FilterSelect>
        <DateRangeFilter
          fromLabel={t('dateFrom')}
          toLabel={t('dateTo')}
          formatHint={t('dateFormatHint')}
          fromValue={dateFrom}
          toValue={dateTo}
          onFromChange={setDateFrom}
          onToChange={setDateTo}
        />
        {hasActiveFilters && (
          <Button size="small" variant="outlined" onClick={handleClearFilters} sx={{ whiteSpace: 'nowrap' }}>
            {t('clearFilters')}
          </Button>
        )}
      </Box>

      {taskId && (
        <Box sx={{ mb: 1 }}>
          <Chip
            size="small"
            color="primary"
            variant="outlined"
            label={t('taskLocateChip').replace('{taskId}', shortenTaskId(taskId))}
            onDelete={handleClearTaskId}
            deleteIcon={<CancelOutlined aria-label={t('taskShowAll')} titleAccess={t('taskShowAll')} />}
          />
        </Box>
      )}

      {error && (
        <Alert severity="error">
          {error}
          <Button variant="contained" size="small" onClick={() => loadTasks(0)}>{t('retry')}</Button>
        </Alert>
      )}

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>
      ) : tasks.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            illustration={<HistoryOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={t('emptyStateTasksFilteredTitle')}
            description={t('emptyStateTasksFilteredDesc')}
          />
        ) : (
          <EmptyState
            illustration={<HistoryOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={t('emptyStateTasksTitle')}
            description={t('emptyStateTasksDesc')}
            action={<Button variant="contained" onClick={() => navigate('/repositories')}>{t('goToRepositories')}</Button>}
          />
        )
      ) : (
        <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Table size="small" sx={{ '& .MuiTableCell-head': { fontWeight: 600 } }}>
            <TableHead>
              <TableRow>
                <SortableHeader label={t('status')} field="status" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
                <SortableHeader label={t('repoName')} field="repo_name" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
                <TableCell>{t('dockColumn')}</TableCell>
                <TableCell>{t('taskTypeColumn')}</TableCell>
                <SortableHeader label={t('source')} field="source" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
                <TableCell>{t('fileChanges')}</TableCell>
                <TableCell>{t('error')}</TableCell>
                <TableCell>{t('config')}</TableCell>
                <SortableHeader label={t('startedAt')} field="started_at" currentSort={sortBy} sortDir={sortDir} onSort={handleSort} />
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {tasks.map((task) => (
                <TableRow key={task.id} sx={taskId === task.id ? { bgcolor: 'action.selected' } : {}}>
                  <TableCell><StatusCell status={task.status} /></TableCell>
                  <TableCell>
                    {task.repo_name ? (
                      deletedItemIds.has(task.sync_item_id) ? (
                        // H17b dead-end row: the sync item is gone, so the repo
                        // link leads nowhere that helps recovery — the name
                        // stays visible as muted plain text.
                        <Box component="span" sx={{ color: 'text.secondary' }}>{task.repo_name}</Box>
                      ) : (
                        // ER-30: open=drawer lets the repositories page open
                        // this repo's drawer directly when the search matches
                        // exactly one repository.
                        <Link component={RouterLink} to={`/repositories?search=${encodeURIComponent(task.repo_name)}&open=drawer`} sx={{ color: 'inherit', textDecoration: 'none' }}>{task.repo_name}</Link>
                      )
                    ) : '—'}
                  </TableCell>
                  <TableCell>{(() => { const dockName = task.dock_id ? docks.find(d => d.id === task.dock_id)?.name : null; return dockName ? <Link component={RouterLink} to={`/docks/${task.dock_id}`} underline="hover">{dockName}</Link> : '—'; })()}</TableCell>
                  <TableCell><Chip size="small" color={getTaskTypeColor(getTaskType(task.runtime_config_snapshot))} label={getTaskTypeLabel(getTaskType(task.runtime_config_snapshot), t)} /></TableCell>
                  <TableCell>{task.source || t('manual')}</TableCell>
                  <TableCell><FileChangesCell added={task.files_added} modified={task.files_modified} deleted={task.files_deleted} /></TableCell>
                  <TableCell><ErrorCell message={task.error_message} category={task.error_category} /></TableCell>
                  <TableCell><ConfigSnapshotCell snapshot={task.runtime_config_snapshot} /></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{formatDateTime(task.started_at)}</Typography></TableCell>
                  <TableCell>
                    {task.status === 'running' && (
                      <IconButton
                        size="small"
                        aria-label={t('cancel')}
                        title={t('cancel')}
                        disabled={cancellingTaskId !== null}
                        onClick={() => handleCancelTask(task.id)}
                      >
                        <StopCircleOutlined fontSize="small" />
                      </IconButton>
                    )}
                    {(task.status === 'failed' || task.status === 'interrupted') && (
                      deletedItemIds.has(task.sync_item_id) ? (
                        // Dead end made honest: the sync item no longer exists,
                        // so retrying can never succeed — say so instead of
                        // leaving a button (and repo link) that lead nowhere.
                        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                          <IconButton size="small" aria-label={t('retry')} title={t('taskItemDeletedHint')} disabled>
                            <ReplayOutlined fontSize="small" />
                          </IconButton>
                          <Typography variant="caption" color="text.disabled">{t('taskItemDeletedHint')}</Typography>
                        </Box>
                      ) : (
                        <IconButton
                          size="small"
                          aria-label={t('retry')}
                          title={t('retry')}
                          disabled={retryingTaskId !== null}
                          onClick={() => handleRetryTask(task)}
                        >
                          <ReplayOutlined fontSize="small" />
                        </IconButton>
                      )
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {total > limit && (
        <Box sx={{ display: 'flex', gap: 1, mt: 2, alignItems: 'center', justifyContent: 'center' }}>
          <Button variant="outlined" size="small" disabled={offset === 0} onClick={() => loadTasks(offset - limit)}>
            {t('prevPage')}
          </Button>
          <Typography variant="caption" color="text.secondary">
            {t('pageInfo').replace('{current}', String(currentPage)).replace('{total}', String(totalPages))}
          </Typography>
          <Button variant="outlined" size="small" disabled={offset + limit >= total} onClick={() => loadTasks(offset + limit)}>
            {t('nextPage')}
          </Button>
        </Box>
      )}
    </PageContainer>
  );
}