import { StatusDot as SharedStatusDot } from './shared/StatusDot';
import type { StatusDotStatus } from './shared/StatusDot';

export function StatusDot({ status }: { status: string | null | undefined }) {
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
  return <SharedStatusDot status={statusMap[status || ''] ?? 'idle'} />;
}
