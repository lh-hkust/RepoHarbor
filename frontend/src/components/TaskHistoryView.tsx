import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import { Box, Typography, Select, MenuItem, TextField, Button, Alert, CircularProgress, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, FormControl, InputLabel, Link, Chip } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';
import HistoryOutlined from '@mui/icons-material/HistoryOutlined';
import { EmptyState } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageHeader } from './shared/PageHeader';
import { PageContainer } from './shared/PageContainer';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { SyncTask } from '../domain';
import { StatusCell } from './StatusCell';
import { FileChangesCell } from './FileChangesCell';
import { ErrorCell } from './ErrorCell';
import { SortableHeader } from './SortableHeader';
import { ConfigSnapshotCell } from './ConfigSnapshotCell';
import { logger } from '../utils/logger';

const ERROR_CATEGORIES = ['', 'network', 'auth', 'not_found', 'git_error', 'api_rate_limit', 'disk_space', 'checksum_mismatch', 'unknown'] as const;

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

export function TaskHistoryView() {
  const { t, docks, repositories } = useConfig();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const taskId = searchParams.get('task_id');
  const [tasks, setTasks] = useState<SyncTask[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState(searchParams.get('filter') ?? '');
  const [repoFilter, setRepoFilter] = useState('');
  const [dockFilter, setDockFilter] = useState('');
  const [errorCategoryFilter, setErrorCategoryFilter] = useState('');
  const [taskTypeFilter, setTaskTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState('started_at');
  const [sortDir, setSortDir] = useState('desc');
  const [offset, setOffset] = useState(0);
  const limit = 20;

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
  }, [repoFilter, dockFilter, statusFilter, errorCategoryFilter, taskTypeFilter, dateFrom, dateTo, sortBy, sortDir]);

  useEffect(() => { loadTasks(0); }, [loadTasks]);

  const handleSort = (field: string) => {
    if (sortBy === field) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
  };

  const hasActiveFilters = Boolean(
    repoFilter || dockFilter || statusFilter || errorCategoryFilter || taskTypeFilter || dateFrom || dateTo,
  );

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
            startIcon={<DownloadIcon />}
            disabled={tasks.length === 0}
            onClick={() => exportToCsv(tasks, `sync-tasks-${getExportTimestamp()}.csv`)}
          >
            {t('taskExportCsv')}
          </Button>
        }
      />

      <Box sx={{ display: 'flex', gap: 1, mb: 2, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <FormControl size="small" sx={{ minWidth: 180 }}>
          <InputLabel>{t('filterByRepo')}</InputLabel>
          <Select label={t('filterByRepo')} value={repoFilter} onChange={(e) => setRepoFilter(e.target.value)}>
            <MenuItem value="">{t('allRepositories')}</MenuItem>
            {repositories.map(r => (
              <MenuItem key={r.id} value={r.id}>{`${r.owner}/${r.repo}`}</MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 140 }}>
          <InputLabel>{t('filterByDock')}</InputLabel>
          <Select label={t('filterByDock')} value={dockFilter} onChange={(e) => setDockFilter(e.target.value)}>
            <MenuItem value="">{t('allDocks')}</MenuItem>
            {docks.map(d => (
              <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 120 }}>
          <InputLabel>{t('status')}</InputLabel>
          <Select label={t('status')} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <MenuItem value="">{t('allStatuses')}</MenuItem>
            <MenuItem value="success">{t('statusSuccess')}</MenuItem>
            <MenuItem value="failed">{t('statusFailed')}</MenuItem>
            <MenuItem value="running">{t('statusRunning')}</MenuItem>
            <MenuItem value="pending">{t('statusPending')}</MenuItem>
            <MenuItem value="awaiting_confirmation">{t('statusAwaitingConfirmation')}</MenuItem>
            <MenuItem value="partial">{t('statusPartial')}</MenuItem>
            <MenuItem value="cancelled">{t('statusCancelled')}</MenuItem>
            <MenuItem value="interrupted">{t('statusInterrupted')}</MenuItem>
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 120 }}>
          <InputLabel>{t('errorCategory')}</InputLabel>
          <Select label={t('errorCategory')} value={errorCategoryFilter} onChange={(e) => setErrorCategoryFilter(e.target.value)}>
            <MenuItem value="">{t('allErrorCategories')}</MenuItem>
            {ERROR_CATEGORIES.filter(c => c).map(c => <MenuItem key={c} value={c}>{c}</MenuItem>)}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 120 }}>
          <InputLabel>{t('taskTypeColumn')}</InputLabel>
          <Select label={t('taskTypeColumn')} value={taskTypeFilter} onChange={(e) => setTaskTypeFilter(e.target.value)}>
            <MenuItem value="">{t('allTaskTypes')}</MenuItem>
            <MenuItem value="sync">{t('taskTypeSync')}</MenuItem>
            <MenuItem value="migrate">{t('taskTypeMigrate')}</MenuItem>
          </Select>
        </FormControl>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-end' }}>
          <TextField type="date" size="small" label={t('dateFrom')} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField type="date" size="small" label={t('dateTo')} value={dateTo} onChange={(e) => setDateTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        </Box>
      </Box>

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
              </TableRow>
            </TableHead>
            <TableBody>
              {tasks.map((task) => (
                <TableRow key={task.id} sx={taskId === task.id ? { bgcolor: 'action.selected' } : {}}>
                  <TableCell><StatusCell status={task.status} /></TableCell>
                  <TableCell>{task.repo_name ? <Link component={RouterLink} to={`/repositories?search=${encodeURIComponent(task.repo_name)}`} sx={{ color: 'inherit', textDecoration: 'none' }}>{task.repo_name}</Link> : '—'}</TableCell>
                  <TableCell>{(() => { const dockName = task.dock_id ? docks.find(d => d.id === task.dock_id)?.name : null; return dockName ? <Link component={RouterLink} to={`/docks/${task.dock_id}`} underline="hover">{dockName}</Link> : '—'; })()}</TableCell>
                  <TableCell><Chip size="small" color={getTaskTypeColor(getTaskType(task.runtime_config_snapshot))} label={getTaskTypeLabel(getTaskType(task.runtime_config_snapshot), t)} /></TableCell>
                  <TableCell>{task.source || t('manual')}</TableCell>
                  <TableCell><FileChangesCell added={task.files_added} modified={task.files_modified} deleted={task.files_deleted} /></TableCell>
                  <TableCell><ErrorCell message={task.error_message} category={task.error_category} /></TableCell>
                  <TableCell><ConfigSnapshotCell snapshot={task.runtime_config_snapshot} /></TableCell>
                  <TableCell><Typography variant="caption" color="text.secondary">{new Date(task.started_at).toLocaleString()}</Typography></TableCell>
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