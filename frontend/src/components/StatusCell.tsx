import { Chip } from '@mui/material';
import CircularProgress from '@mui/material/CircularProgress';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import CancelIcon from '@mui/icons-material/Cancel';
import ScheduleIcon from '@mui/icons-material/Schedule';
import RemoveCircleIcon from '@mui/icons-material/RemoveCircle';
import PendingActionsOutlinedIcon from '@mui/icons-material/PendingActionsOutlined';
import RuleOutlinedIcon from '@mui/icons-material/RuleOutlined';
import { useConfig } from '../context/ConfigContext';
import { statusSemanticColor } from '../theme/statusColor';

interface StatusCellProps {
  status: string;
}

export function StatusCell({ status }: StatusCellProps) {
  const { t } = useConfig();
  const config: Record<string, { icon: React.ReactElement; label: string }> = {
    success: { icon: <CheckCircleOutlinedIcon fontSize="small" />, label: t('statusSuccess') },
    failed: { icon: <CancelIcon fontSize="small" />, label: t('statusFailed') },
    running: { icon: <CircularProgress size={14} />, label: t('statusRunning') },
    pending: { icon: <ScheduleIcon fontSize="small" />, label: t('statusPending') },
    cancelled: { icon: <RemoveCircleIcon fontSize="small" />, label: t('statusCancelled') },
    interrupted: { icon: <RemoveCircleIcon fontSize="small" />, label: t('statusInterrupted') },
    // T9: a checksum conflict decision point parked on the task (warning
    // orange), and a conflict resolved by keeping local files (partial).
    awaiting_confirmation: { icon: <PendingActionsOutlinedIcon fontSize="small" />, label: t('statusAwaitingConfirmation') },
    partial: { icon: <RuleOutlinedIcon fontSize="small" />, label: t('statusPartial') },
    unknown: { icon: <RemoveCircleIcon fontSize="small" />, label: t('statusCancelled') },
  };
  const cfg = config[status] || config.cancelled;
  // Chip color comes from the canonical status -> semantic color mapping
  // (VI-12): running=info, pending=warning, failed/interrupted=error,
  // cancelled=neutral.
  return (
    <Chip
      size="small"
      color={statusSemanticColor(status)}
      icon={cfg.icon}
      label={cfg.label}
    />
  );
}
