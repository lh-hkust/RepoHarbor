import { useState, useEffect, useCallback } from 'react';
import {
  Box,
  Typography,
  Chip,
  Button,
  CircularProgress,
  TableContainer,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Tooltip,
} from '@mui/material';
import { EmptyState, StatusDot } from './shared';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { SyncTask } from '../domain';

type SyncTaskStatus = SyncTask['status'];

function statusToDot(status: SyncTaskStatus): 'synced' | 'error' | 'syncing' | 'idle' {
  switch (status) {
    case 'success': return 'synced';
    case 'failed': return 'error';
    case 'running': return 'syncing';
    default: return 'idle';
  }
}

function formatDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}

function computeDuration(task: SyncTask): number {
  if (!task.finished_at) return 0;
  const start = new Date(task.started_at).getTime();
  const end = new Date(task.finished_at).getTime();
  return Math.max(0, Math.round((end - start) / 1000));
}

function getItemName(task: SyncTask): string {
  if (task.repo_name) return task.repo_name;
  return task.source || task.id;
}

function getOverallStatus(tasks: SyncTask[]): SyncTaskStatus {
  if (tasks.length === 0) return 'cancelled';
  const hasFailed = tasks.some((t) => t.status === 'failed');
  const hasRunning = tasks.some((t) => t.status === 'running');
  if (hasRunning) return 'running';
  if (hasFailed) return 'failed';
  return 'success';
}

interface BatchSyncSummaryProps {
  batchId?: string;
  taskIds?: string[];
  onRetry?: () => void;
}

export function BatchSyncSummary({ batchId, taskIds, onRetry }: BatchSyncSummaryProps) {
  const { t } = useConfig();
  const [tasks, setTasks] = useState<SyncTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fetched: SyncTask[] = [];
      if (taskIds && taskIds.length > 0) {
        for (const id of taskIds) {
          const res = await api.listTasksFiltered({ task_id: id });
          fetched.push(...res.tasks);
        }
      } else if (batchId) {
        const res = await api.listTasksFiltered({ batch_id: batchId });
        fetched.push(...res.tasks);
      }
      setTasks(fetched);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setTasks([]);
    }
    setLoading(false);
  }, [batchId, taskIds]);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const successCount = tasks.filter((t) => t.status === 'success').length;
  const failureCount = tasks.filter((t) => t.status === 'failed').length;
  const totalDuration = tasks.reduce((sum, t) => sum + computeDuration(t), 0);
  const overall = getOverallStatus(tasks);
  const hasFailures = failureCount > 0;

  const taskStatusLabel: Record<string, string> = {
    success: t('taskStatusSuccess'),
    failed: t('taskStatusFailed'),
    running: t('taskStatusRunning'),
    pending: t('taskStatusPending'),
    cancelled: t('taskStatusCancelled'),
    interrupted: t('taskStatusInterrupted'),
  };

  const overallColor: 'success' | 'error' | 'warning' | 'default' =
    overall === 'success' ? 'success' :
    overall === 'failed' ? 'error' :
    overall === 'running' ? 'warning' : 'default';

  const overallLabel =
    overall === 'success' ? t('allSuccess') :
    overall === 'failed' ? t('hasFailures') :
    overall === 'running' ? t('inProgressLabel') : t('noData');

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error) {
    return (
      <Box sx={{ py: 2 }}>
        <Typography color="error">{error}</Typography>
        <Button variant="outlined" size="small" sx={{ mt: 1 }} onClick={loadTasks}>
          {t('retryButton')}
        </Button>
      </Box>
    );
  }

  if (tasks.length === 0) {
    return <EmptyState title={t('noBatchSyncData')} description={t('noBatchSyncDataHint')} />;
  }

  return (
    <Box>
      <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap', mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography variant="body2" color="text.secondary">{t('totalLabel')}</Typography>
          <Typography variant="body2" fontWeight={600}>{tasks.length}</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <StatusDot status="synced" size="small" />
          <Typography variant="body2" color="text.secondary">{t('successLabel')}</Typography>
          <Typography variant="body2" fontWeight={600}>{successCount}</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <StatusDot status="error" size="small" />
          <Typography variant="body2" color="text.secondary">{t('failedLabel')}</Typography>
          <Typography variant="body2" fontWeight={600}>{failureCount}</Typography>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Typography variant="body2" color="text.secondary">{t('durationLabel')}</Typography>
          <Typography variant="body2" fontWeight={600}>{formatDuration(totalDuration)}</Typography>
        </Box>
        <Chip size="small" color={overallColor} label={overallLabel} />
        {hasFailures && onRetry && (
          <Button variant="outlined" size="small" onClick={onRetry}>
            {t('retryFailed')}
          </Button>
        )}
      </Box>

      <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
        <Table size="small" sx={{ '& .MuiTableCell-head': { fontWeight: 600 } }}>
          <TableHead>
            <TableRow>
              <TableCell>{t('itemHeader')}</TableCell>
              <TableCell>{t('status')}</TableCell>
              <TableCell>{t('duration')}</TableCell>
              <TableCell>{t('error')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {tasks.map((task) => {
              const duration = computeDuration(task);
              const itemName = getItemName(task);
              const truncated = itemName.length > 40;
              const display = truncated ? itemName.slice(0, 37) + '...' : itemName;
              return (
                <TableRow key={task.id}>
                  <TableCell>
                    {truncated ? (
                      <Tooltip title={itemName} placement="top">
                        <Typography variant="body2" sx={{ cursor: 'default' }}>{display}</Typography>
                      </Tooltip>
                    ) : (
                      <Typography variant="body2">{display}</Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <StatusDot status={statusToDot(task.status)} size="small" />
                      <Typography variant="body2">{taskStatusLabel[task.status] ?? task.status}</Typography>
                    </Box>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {duration > 0 ? formatDuration(duration) : '—'}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    {task.error_message ? (
                      <Tooltip title={task.error_message} placement="top">
                        <Typography
                          variant="body2"
                          color="error.main"
                          sx={(theme) => ({
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            maxWidth: theme.spacing(25),
                            cursor: 'default',
                          })}
                        >
                          {task.error_message}
                        </Typography>
                      </Tooltip>
                    ) : (
                      <Typography variant="body2" color="text.disabled">—</Typography>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
