import { Box, LinearProgress, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { TaskEvent } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { getPhaseLabel } from '../utils/phaseLabels';

interface SyncProgressBarProps {
  event: TaskEvent | null;
}

export function SyncProgressBar({ event }: SyncProgressBarProps) {
  const { t } = useConfig();
  const theme = useTheme();

  if (!event) return null;

  const isCloneProgress = event.type === 'clone_progress';
  const isPhaseChange = event.type === 'phase_change';
  const current = event.current ?? 0;
  const total = event.total ?? 0;
  const hasValidTotal = total > 0;
  const percent = hasValidTotal ? Math.round((current / total) * 100) : 0;

  const label = isCloneProgress
    ? t('cloning')
    : isPhaseChange
      ? getPhaseLabel(event.phase, t)
      : t('syncPhaseSyncing');

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: theme.spacing(1),
        width: '100%',
        minWidth: 0,
      }}
      role="progressbar"
      aria-valuenow={hasValidTotal ? current : undefined}
      aria-valuemin={0}
      aria-valuemax={hasValidTotal ? total : undefined}
      aria-live="polite"
    >
      <LinearProgress
        variant={hasValidTotal ? 'determinate' : 'indeterminate'}
        value={hasValidTotal ? percent : undefined}
        sx={{
          flex: 1,
          minWidth: 0,
          '& .MuiLinearProgress-bar': {
            transition: 'transform 0.3s ease-out',
          },
        }}
      />
      <Typography
        variant="caption"
        sx={{
          whiteSpace: 'nowrap',
          color: 'text.secondary',
        }}
      >
        {hasValidTotal
          ? `${label} ${percent}% (${current}/${total})`
          : `${t('processing')}...`}
      </Typography>
    </Box>
  );
}