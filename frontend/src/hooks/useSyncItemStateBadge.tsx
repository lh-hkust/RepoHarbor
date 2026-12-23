import type { ReactNode } from 'react';
import { Box, Chip, CircularProgress, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined'; // VI-14: outlined family
import Pause from '@mui/icons-material/Pause';
import type { SyncItem, TaskEvent } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { SyncProgressBar } from '../components/SyncProgressBar';
import { SyncResultBadge } from '../components/SyncResultBadge';
import { getPhaseLabel } from '../utils/phaseLabels';

interface UseSyncItemStateBadgeParams {
  item: SyncItem;
  taskProgress?: TaskEvent;
  isBackoff: boolean;
  backoffRemaining: number;
  /** T1 (裁决 E): live sync phase while the optimistic window is open. When
   *  no SSE phase event has arrived yet, 'preview' labels the badge
   *  "previewing" instead of the generic "syncing". */
  syncPhase?: 'preview' | 'execute';
}

export function useSyncItemStateBadgeRender({ item, taskProgress, isBackoff, backoffRemaining, syncPhase }: UseSyncItemStateBadgeParams): ReactNode {
  const { t } = useConfig();
  const theme = useTheme();

  const pausedChip = (
    <Chip
      size="small"
      icon={<Pause style={{ fontSize: '1rem' }} />}
      label={t('paused')}
      variant="outlined"
      sx={{ color: 'text.secondary' }}
    />
  );

  switch (item.current_state) {
    case 'queued':
      return <Chip size="small" color="warning" label={t('statusPending')} />;
    case 'paused':
      return pausedChip;
    case 'syncing': {
      if (taskProgress?.type === 'task_completed') {
        if (taskProgress.status === 'success') {
          return (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(0.5) }}>
              <CheckCircleOutlinedIcon color="success" fontSize="small" />
              <SyncResultBadge event={taskProgress} fadeOutAfter={5000} />
            </Box>
          );
        }
        if (taskProgress.status === 'failed') {
          return <Chip size="small" color="error" label={t('syncPhaseFailed')} />;
        }
      }
      if (isBackoff) {
        const total = taskProgress?.total ?? 0;
        const elapsed = total > 0 ? total - backoffRemaining : 0;
        const percent = total > 0 ? Math.round((elapsed / total) * 100) : 0;
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(1) }} aria-live="polite">
            <CircularProgress
              size={theme.spacing(2.5)}
              variant="determinate"
              value={percent}
              thickness={4}
            />
            <Typography
              variant="caption"
              sx={{
                color: 'info.main',
                whiteSpace: 'nowrap',
                // Progress-column stability: the countdown ticks every second
                // and its digit count changes at 100 -> 99 and 10 -> 9, which
                // used to shift the trailing sibling badges and the status
                // column's table width. tabular-nums pins same-count ticks,
                // the reserved min-width (fits `Retry in 9999s` /
                // `9999 秒后重试`) absorbs count changes, and right alignment
                // anchors the seconds so the block grows left, not right.
                fontVariantNumeric: 'tabular-nums',
                minWidth: '14ch',
                textAlign: 'right',
              }}
            >
              {backoffRemaining > 0
                ? t('retryIn').replace('{seconds}', String(backoffRemaining))
                : t('retrying')}
            </Typography>
          </Box>
        );
      }
      if (taskProgress?.type === 'phase_change' || taskProgress?.type === 'clone_progress') {
        return <SyncProgressBar event={taskProgress} />;
      }
      // T1 (裁决 E): an SSE phase event (taskProgress.phase) wins unchanged;
      // only the no-signal-yet window consults the row-level phase.
      const phaseLabel = !taskProgress?.phase && syncPhase === 'preview'
        ? t('syncPhasePreviewing')
        : getPhaseLabel(taskProgress?.phase, t);
      return (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(0.5) }}>
          <CircularProgress size={theme.spacing(2.5)} thickness={4} />
          <Typography
            variant="caption"
            sx={{
              color: 'info.main',
              whiteSpace: 'nowrap',
              // Progress-column stability: phase labels differ in width
              // (Previewing vs Syncing / 预览中 vs 同步中), which used to
              // reflow the trailing badges on every phase change. The
              // reserved min-width fits the longest label (Previewing /
              // syncPhasePreviewing) so the badge keeps a constant width;
              // left alignment keeps the word starting at a fixed x right
              // after the spinner.
              minWidth: '10ch',
            }}
          >
            {phaseLabel}
          </Typography>
        </Box>
      );
    }
    case 'error':
      return <Chip size="small" color="error" label={t('syncPhaseFailed')} />;
    default:
      // The backend's current_state is transient (idle/error/...); the paused
      // flag is the durable marker. After a refresh, paused items surface
      // here rather than through the 'paused' state value, which only the
      // optimistic local toggle produces (IN-11).
      if (item.paused) return pausedChip;
      return null;
  }
}
