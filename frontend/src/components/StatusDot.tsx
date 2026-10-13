import { StatusDot as SharedStatusDot } from './shared/StatusDot';
import type { StatusDotStatus, StatusDotSize } from './shared/StatusDot';

interface StatusDotProps {
  status: string | null | undefined;
  size?: StatusDotSize;
}

export function StatusDot({ status, size }: StatusDotProps) {
  const statusMap: Record<string, StatusDotStatus> = {
    success: 'synced',
    synced: 'synced',
    running: 'syncing',
    syncing: 'syncing',
    failed: 'error',
    error: 'error',
    pending: 'pending',
    idle: 'idle',
    cancelled: 'idle',
    interrupted: 'idle',
  };
  return <SharedStatusDot status={statusMap[status || ''] ?? 'idle'} size={size} />;
}
