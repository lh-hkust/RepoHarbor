import type { DiskUsage } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { Box, LinearProgress, Typography } from '@mui/material';

interface DiskUsageBarProps {
  usage: DiskUsage;
  label?: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function DiskUsageBar({ usage, label }: DiskUsageBarProps) {
  const { t } = useConfig();
  const total = usage.total_bytes;
  const used = usage.used_bytes;
  const available = usage.available_bytes;
  const usedPercent = total > 0 ? (used / total) * 100 : 0;
  const isLow = usedPercent > 90;
  const isWarning = usedPercent > 75;
  const barColor = isLow ? 'error' : isWarning ? 'warning' : 'primary';

  return (
    <Box>
      {label && (
        <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5 }}>
          {label}
        </Typography>
      )}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <LinearProgress
          variant="determinate"
          value={usedPercent}
          color={barColor}
          sx={{ height: 8, borderRadius: 4, flex: 1 }}
        />
        <Typography
          variant="caption"
          sx={{ whiteSpace: 'nowrap' }}
          color={isLow ? 'error' : isWarning ? 'warning.main' : 'text.secondary'}
        >
          {formatBytes(available)} {t('diskUsageAvailable')} / {formatBytes(total)}
        </Typography>
      </Box>
      {isLow && (
        <Typography variant="caption" color="error" sx={{ mt: 0.5 }}>
          {t('diskUsageLowSpaceWarning')}
        </Typography>
      )}
    </Box>
  );
}
