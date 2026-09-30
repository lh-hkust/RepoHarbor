import { Box } from '@mui/material';

export type StatusDotStatus = 'synced' | 'syncing' | 'error' | 'pending' | 'idle';
export type StatusDotSize = 'small' | 'medium' | 'large';

interface StatusDotProps {
  status?: StatusDotStatus;
  size?: StatusDotSize;
  color?: string;
}

const colorMap: Record<StatusDotStatus, string> = {
  synced: 'success.main',
  syncing: 'primary.main',
  error: 'error.main',
  pending: 'warning.main',
  idle: 'text.disabled',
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
