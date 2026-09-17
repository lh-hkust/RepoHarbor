import { Box } from '@mui/material';

export type StatusDotStatus = 'synced' | 'syncing' | 'error' | 'pending' | 'idle';
export type StatusDotSize = 'small' | 'medium';

interface StatusDotProps {
  status: StatusDotStatus;
  size?: StatusDotSize;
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
};

export function StatusDot({ status, size = 'medium' }: StatusDotProps) {
  const dotSize = sizeMap[size];
  const sx = {
    width: dotSize,
    height: dotSize,
    borderRadius: '50%',
    display: 'inline-block',
    bgcolor: colorMap[status],
    ...(status === 'syncing' ? { animation: 'pulse 1.5s ease-in-out infinite' } : {}),
  } as const;

  return <Box component="span" sx={sx} />;
}
