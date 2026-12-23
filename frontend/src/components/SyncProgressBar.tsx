import { Box, LinearProgress, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { TaskEvent } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { getPhaseLabel } from '../utils/phaseLabels';

interface SyncProgressBarProps {
  event: TaskEvent | null;
}

/**
 * Reserved readout width, in `ch` (digit advance once tabular-nums is on).
 * It covers the widest realistic form of every locale's readout —
 * `Previewing 100% (99999/99999)` (en) / `预览中 100% (99999/99999)` (zh) —
 * so the text block keeps a constant width while the percent, current and
 * total counts cross digit boundaries and the phase label changes mid-sync.
 * The LinearProgress next to it is flex:1, so a stable text block also pins
 * the bar's right edge (and the status column's preferred table width).
 */
const PROGRESS_READOUT_MIN_CH = '28ch';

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
          // Progress-column stability: the readout shares a flex row with a
          // flex:1 LinearProgress, so any text width change moves the bar's
          // right edge (and the enclosing status column re-sizes). The three
          // properties together keep the block geometrically stable:
          // tabular-nums pins same-digit-count changes (3% -> 4%), the
          // reserved min-width absorbs digit-count changes (9/400 -> 10/400)
          // and label swaps (Cloning -> Previewing), and right alignment
          // anchors the numbers so growth extends left, away from the bar.
          fontVariantNumeric: 'tabular-nums',
          minWidth: PROGRESS_READOUT_MIN_CH,
          textAlign: 'right',
        }}
      >
        {hasValidTotal
          ? `${label} ${percent}% (${current}/${total})`
          : `${t('processing')}...`}
      </Typography>
    </Box>
  );
}