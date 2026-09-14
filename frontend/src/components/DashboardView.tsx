import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardContent, Typography, Button, IconButton, Chip, LinearProgress, List, ListItem } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { DashboardSummary } from '../domain';
import { formatSize } from '../utils/format';

export function DashboardView() {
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

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}><Typography variant="body2" color="text.secondary">{t('loading')}</Typography></Box>;
  if (error) return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, p: 4 }}>
      <Typography>{t('dashboardError')}</Typography>
      <Button variant="contained" onClick={fetchData}>{t('retry')}</Button>
    </Box>
  );
  if (!data) return null;

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h4">{t('dashboardTitle')}</Typography>
        <IconButton onClick={fetchData}><RefreshIcon /></IconButton>
      </Box>

      <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        <Card sx={{ cursor: 'pointer', minWidth: 120 }} onClick={() => navigate('/repositories?filter=failed')}>
          <CardContent>
            <Typography variant="h3" color="error.main">{data.status_counts.failed}</Typography>
            <Typography variant="body2" color="text.secondary">{t('dashboardFailed')}</Typography>
          </CardContent>
        </Card>
        <Card sx={{ minWidth: 120 }}>
          <CardContent>
            <Typography variant="h3">{data.status_counts.total}</Typography>
            <Typography variant="body2" color="text.secondary">{t('dashboardTotal')}</Typography>
          </CardContent>
        </Card>
        <Card sx={{ minWidth: 120 }}>
          <CardContent>
            <Typography variant="h3" color="success.main">{data.status_counts.success}</Typography>
            <Typography variant="body2" color="text.secondary">{t('dashboardSuccess')}</Typography>
          </CardContent>
        </Card>
        <Card sx={{ minWidth: 120 }}>
          <CardContent>
            <Typography variant="h3">{data.status_counts.in_progress}</Typography>
            <Typography variant="body2" color="text.secondary">{t('dashboardInProgress')}</Typography>
          </CardContent>
        </Card>
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6">{t('dashboardRecentTasks')}</Typography>
        {data.recent_tasks.length === 0 ? (
          <Typography variant="body2" color="text.secondary">{t('dashboardNoTasks')}</Typography>
        ) : (
          <List>
            {data.recent_tasks.map(task => (
              <ListItem key={task.task_id} onClick={() => navigate(`/tasks?task_id=${task.task_id}`)} sx={{ cursor: 'pointer' }}>
                <Chip size="small" label={task.status} color={task.status === 'success' ? 'success' : task.status === 'failed' ? 'error' : 'default'} />
                <Typography variant="body2" sx={{ ml: 1 }}>{task.repo_name}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{task.executed_at}</Typography>
              </ListItem>
            ))}
          </List>
        )}
      </Box>

      <Card sx={{ cursor: 'pointer', mb: 3 }} onClick={() => navigate('/storage-stats')}>
        <CardContent>
          <Typography variant="h6">{t('dashboardStorage')}</Typography>
          {data.storage_summary.total_size === 0 ? (
            <Typography variant="body2" color="text.secondary">{t('dashboardNoStorage')}</Typography>
          ) : (
            <Box>
              <Typography variant="h5">{formatSize(data.storage_summary.total_size)}</Typography>
              {data.storage_summary.per_platform.map(p => (
                <Box key={p.platform} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography variant="caption">{p.platform}</Typography>
                  <LinearProgress variant="determinate" value={p.percentage} sx={{ flex: 1 }} />
                  <Typography variant="caption">{p.percentage.toFixed(1)}%</Typography>
                </Box>
              ))}
            </Box>
          )}
        </CardContent>
      </Card>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="outlined" onClick={() => navigate('/repositories')}>{t('dashboardAddSync')}</Button>
        <Button variant="outlined" onClick={() => navigate('/tasks')}>{t('dashboardSyncAll')}</Button>
        <Button variant="outlined" onClick={() => navigate('/tasks')}>{t('dashboardViewTasks')}</Button>
      </Box>
    </Box>
  );
}