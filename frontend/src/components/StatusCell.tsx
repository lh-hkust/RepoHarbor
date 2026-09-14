import { useConfig } from '../context/ConfigContext';

interface StatusCellProps {
  status: string;
}

const CheckCircleSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
  </svg>
);
const XCircleSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="10" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" />
  </svg>
);
const LoaderSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <line x1="12" y1="2" x2="12" y2="6" /><line x1="12" y1="18" x2="12" y2="22" /><line x1="4.93" y1="4.93" x2="7.76" y2="7.76" /><line x1="16.24" y1="16.24" x2="19.07" y2="19.07" /><line x1="2" y1="12" x2="6" y2="12" /><line x1="18" y1="12" x2="22" y2="12" /><line x1="4.93" y1="19.07" x2="7.76" y2="16.24" /><line x1="16.24" y1="7.76" x2="19.07" y2="4.93" />
  </svg>
);
const ClockSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
  </svg>
);
const MinusCircleSvg = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="10" /><line x1="8" y1="12" x2="16" y2="12" />
  </svg>
);

export function StatusCell({ status }: StatusCellProps) {
  const { t } = useConfig();
  const config: Record<string, { icon: () => JSX.Element; color: string; label: string; spin?: boolean }> = {
    success: { icon: CheckCircleSvg, color: 'var(--success)', label: t('statusSuccess') },
    failed: { icon: XCircleSvg, color: 'var(--danger)', label: t('statusFailed') },
    running: { icon: LoaderSvg, color: 'var(--warning)', label: t('statusRunning'), spin: true },
    pending: { icon: ClockSvg, color: 'var(--text-tertiary)', label: t('statusPending') },
    cancelled: { icon: MinusCircleSvg, color: 'var(--text-tertiary)', label: t('statusCancelled') },
    interrupted: { icon: MinusCircleSvg, color: 'var(--text-tertiary)', label: t('statusInterrupted') },
  };
  const cfg = config[status] || config.cancelled;
  const Icon = cfg.icon;
  return (
    <span className="flex-row gap-1" role="img" aria-label={cfg.label}>
      <span style={{ color: cfg.color, ...(cfg.spin && { animation: 'spin 1s linear infinite' }) }}>
        <Icon />
      </span>
      <span style={{ color: cfg.color }}>
        {cfg.label}
      </span>
    </span>
  );
}
