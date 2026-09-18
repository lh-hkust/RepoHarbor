import { Box, Typography, Chip, Button, Paper, CircularProgress } from '@mui/material';
import { EmptyState, StatusDot } from './shared';
import { useConfig } from '../context/ConfigContext';

export interface Anomaly {
  item_id: string;
  item_name: string;
  error_message: string;
  error_category: string;
  failed_at: string;
  retry_count: number;
  last_retry_at?: string;
}

interface AnomalyDetailPanelProps {
  anomalies: Anomaly[];
  loading?: boolean;
  onRetry?: (item_id: string) => void;
}

function formatRelativeTime(iso: string): string {
  const now = Date.now();
  const then = new Date(iso).getTime();
  const diffMs = now - then;
  const diffSecs = Math.floor(diffMs / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString();
}

function getChipColor(category: string): 'error' | 'warning' | 'default' {
  const fatal = ['fatal', 'critical', 'network', 'auth', 'disk_space'];
  const major = ['api_rate_limit', 'git_error', 'not_found'];
  if (fatal.includes(category)) return 'error';
  if (major.includes(category)) return 'warning';
  return 'default';
}

export function AnomalyDetailPanel({ anomalies, loading, onRetry }: AnomalyDetailPanelProps) {
  const { t } = useConfig();
  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (anomalies.length === 0) {
    return <EmptyState title={t('noAnomaliesDetected')} />;
  }

  const categoryGroups = anomalies.reduce<Record<string, number>>((acc, a) => {
    acc[a.error_category] = (acc[a.error_category] || 0) + 1;
    return acc;
  }, {});

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        <Typography variant="h6">
          {anomalies.length} {anomalies.length === 1 ? t('anomalySingular') : t('anomalyPlural')}
        </Typography>
        {Object.entries(categoryGroups).map(([cat, count]) => (
          <Chip
            key={cat}
            label={`${cat}: ${count}`}
            size="small"
            color={getChipColor(cat)}
            variant="outlined"
          />
        ))}
      </Box>

      {anomalies.map((anomaly) => (
        <Paper key={anomaly.item_id} sx={{ p: 2, mb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <StatusDot status="error" size="small" />
            <Typography variant="subtitle2" sx={{ flex: 1 }}>
              {anomaly.item_name}
            </Typography>
            <Chip
              label={anomaly.error_category}
              size="small"
              color={getChipColor(anomaly.error_category)}
            />
          </Box>

          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ wordBreak: 'break-all', mb: 1 }}
          >
            {anomaly.error_message}
          </Typography>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="caption" color="text.secondary">
              {t('failedAt')} {formatRelativeTime(anomaly.failed_at)}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('retriesLabel')} {anomaly.retry_count}
            </Typography>
            {anomaly.last_retry_at && (
              <Typography variant="caption" color="text.secondary">
                {t('lastRetryLabel')} {formatRelativeTime(anomaly.last_retry_at)}
              </Typography>
            )}
            {onRetry && (
              <Button
                size="small"
                variant="outlined"
                onClick={() => onRetry(anomaly.item_id)}
                sx={{ ml: 'auto' }}
              >
                {t('retryButton')}
              </Button>
            )}
          </Box>
        </Paper>
      ))}
    </Box>
  );
}
