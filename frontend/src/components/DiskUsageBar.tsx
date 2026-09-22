import type { DiskUsage } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { Box, LinearProgress, Typography } from '@mui/material';
import { formatSize } from '../utils/format';

interface DiskUsageBarProps {
  usage: DiskUsage;
  label?: string;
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
          {formatSize(available)} {t('diskUsageAvailable')} / {formatSize(total)}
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
