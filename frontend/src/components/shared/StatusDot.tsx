import { Box } from '@mui/material';

export type StatusDotStatus = 'synced' | 'syncing' | 'error' | 'pending' | 'idle';
export type StatusDotSize = 'small' | 'medium' | 'large';

interface StatusDotProps {
  status?: StatusDotStatus;
  size?: StatusDotSize;
  color?: string;
}

// Dot colors follow the canonical status -> semantic color mapping (VI-12):
// synced=success, syncing=info (blue), error=error, pending=warning,
// idle=text.secondary (neutral, kept >= 3:1 on both themes per VI-13).
const colorMap: Record<StatusDotStatus, string> = {
  synced: 'success.main',
  syncing: 'info.main',
  error: 'error.main',
  pending: 'warning.main',
  idle: 'text.secondary',
};

const sizeMap: Record<StatusDotSize, number> = {
  small: 6,
  medium: 8,
  large: 12,
};

export function StatusDot({ status = 'idle', size = 'medium', color }: StatusDotProps) {
  const dotSize = sizeMap[size];
  const resolvedColor = color ?? colorMap[status];
  const sx = {
    width: dotSize,
    height: dotSize,
    borderRadius: '50%',
    display: 'inline-block',
    bgcolor: resolvedColor,
    ...(status === 'syncing' && !color ? { animation: 'pulse 1.5s ease-in-out infinite' } : {}),
  } as const;

  return <Box component="span" sx={sx} />;
}
