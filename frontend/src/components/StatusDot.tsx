import { StatusDot as SharedStatusDot } from './shared/StatusDot';
import type { StatusDotStatus, StatusDotSize } from './shared/StatusDot';
import { statusSemanticColor } from '../theme/statusColor';
import type { StatusSemanticColor } from '../theme/statusColor';

interface StatusDotProps {
  status: string | null | undefined;
  size?: StatusDotSize;
}

// Derives the dot state from the canonical status -> semantic color mapping
// (VI-12) so backend statuses (success/failed/running/pending/cancelled/
// interrupted/...) are tinted identically everywhere.
const semanticToDotStatus: Record<StatusSemanticColor, StatusDotStatus> = {
  success: 'synced',
  info: 'syncing',
  warning: 'pending',
  error: 'error',
  default: 'idle',
};

export function StatusDot({ status, size }: StatusDotProps) {
  const dotStatus = semanticToDotStatus[statusSemanticColor(status)];
  return <SharedStatusDot status={dotStatus} size={size} />;
}
