import { useState, useEffect, useRef } from 'react';
import { Box, Chip, Fade } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type { TaskEvent } from '../domain';
import { useConfig } from '../context/ConfigContext';

interface SyncResultBadgeProps {
  event: TaskEvent;
  fadeOutAfter?: number;
}

function useCountUp(target: number, duration: number): number {
  const [value, setValue] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (target <= 0) {
      setValue(0);
      return;
    }
    const startTime = performance.now();
    const animate = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setValue(Math.round(target * eased));
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(animate);
      }
    };
    rafRef.current = requestAnimationFrame(animate);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target, duration]);

  return value;
}

export function SyncResultBadge({ event, fadeOutAfter }: SyncResultBadgeProps) {
  const { t } = useConfig();
  const theme = useTheme();
  const [visible, setVisible] = useState(true);
  const [shouldRender, setShouldRender] = useState(true);

  useEffect(() => {
    if (fadeOutAfter && fadeOutAfter > 0) {
      const fadeTimer = setTimeout(() => setVisible(false), fadeOutAfter);
      return () => clearTimeout(fadeTimer);
    }
  }, [fadeOutAfter]);

  useEffect(() => {
    if (!visible) {
      const unmountTimer = setTimeout(
        () => setShouldRender(false),
        theme.transitions.duration.standard,
      );
      return () => clearTimeout(unmountTimer);
    }
  }, [visible, theme.transitions.duration.standard]);

  const added = useCountUp(event.files_added ?? 0, 1000);
  const modified = useCountUp(event.files_modified ?? 0, 1000);
  const deleted = useCountUp(event.files_deleted ?? 0, 1000);
  const duration = event.duration_secs ?? 0;

  if (!shouldRender) return null;

  const hasAnyChanges = (event.files_added ?? 0) > 0 || (event.files_modified ?? 0) > 0 || (event.files_deleted ?? 0) > 0;

  return (
    <Fade in={visible} timeout={theme.transitions.duration.standard}>
      <Box
        role="status"
        aria-live="polite"
        sx={{
          display: 'flex',
          gap: theme.spacing(0.5),
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        {hasAnyChanges && (
          <>
            {(event.files_added ?? 0) > 0 && (
              <Chip
                size="small"
                color="success"
                label={`+${added} ${t('filesAdded')}`}
              />
            )}
            {(event.files_modified ?? 0) > 0 && (
              <Chip
                size="small"
                color="warning"
                label={`~${modified} ${t('filesModified')}`}
              />
            )}
            {(event.files_deleted ?? 0) > 0 && (
              <Chip
                size="small"
                color="error"
                label={`-${deleted} ${t('filesDeleted')}`}
              />
            )}
          </>
        )}
        {duration > 0 && (
          <Chip
            size="small"
            variant="outlined"
            label={`${duration}s`}
          />
        )}
      </Box>
    </Fade>
  );
}