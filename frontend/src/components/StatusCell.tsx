import { Chip } from '@mui/material';
import CircularProgress from '@mui/material/CircularProgress';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import ScheduleIcon from '@mui/icons-material/Schedule';
import RemoveCircleIcon from '@mui/icons-material/RemoveCircle';
import { useConfig } from '../context/ConfigContext';

interface StatusCellProps {
  status: string;
}

export function StatusCell({ status }: StatusCellProps) {
  const { t } = useConfig();
  const config: Record<string, { icon: React.ReactElement; color: 'success' | 'error' | 'warning' | 'default'; label: string }> = {
    success: { icon: <CheckCircleIcon fontSize="small" />, color: 'success', label: t('statusSuccess') },
    failed: { icon: <CancelIcon fontSize="small" />, color: 'error', label: t('statusFailed') },
    running: { icon: <CircularProgress size={14} />, color: 'warning', label: t('statusRunning') },
    pending: { icon: <ScheduleIcon fontSize="small" />, color: 'default', label: t('statusPending') },
    cancelled: { icon: <RemoveCircleIcon fontSize="small" />, color: 'default', label: t('statusCancelled') },
    interrupted: { icon: <RemoveCircleIcon fontSize="small" />, color: 'default', label: t('statusInterrupted') },
    unknown: { icon: <RemoveCircleIcon fontSize="small" />, color: 'default', label: t('statusCancelled') },
  };
  const cfg = config[status] || config.cancelled;
  return (
    <Chip
      size="small"
      color={cfg.color}
      icon={cfg.icon}
      label={cfg.label}
    />
  );
}
