import { Box, LinearProgress, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { TaskEvent } from '../domain';
import { useConfig } from '../context/ConfigContext';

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

  const getLabel = () => {
    if (isCloneProgress) return t('cloning');
    if (isPhaseChange) {
      switch (event.phase) {
        case 'clone':
          return t('cloning');
        case 'compare':
          return t('syncPhasePreviewing');
        case 'apply':
          return t('syncPhaseSyncing');
        case 'download':
          return t('syncPhaseSyncing');
        default:
          return t('syncPhaseSyncing');
      }
    }
    return t('syncPhaseSyncing');
  };

  const label = getLabel();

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
      aria-valuenow={hasValidTotal ? percent : undefined}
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
          transition: 'transform 0.3s ease-out',
          '& .MuiLinearProgress-bar': {
            transition: 'transform 0.3s ease-out',
          },
        }}
      />
      <Typography
        variant="caption"
        sx={{
          whiteSpace: 'nowrap',
          color: theme.palette.text.secondary,
          fontSize: '0.75rem',
        }}
      >
        {hasValidTotal
          ? `${label} ${percent}% (${current}/${total})`
          : `${t('processing')}...`}
      </Typography>
    </Box>
  );
}
