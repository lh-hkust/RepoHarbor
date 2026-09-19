import { Link, Tooltip } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';

export function InteractiveUrl({ url }: { url: string }) {
  const { t } = useConfig();
  const isSafeUrl = /^https?:\/\//i.test(url);
  const safeHref = isSafeUrl ? url : '#';

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isSafeUrl) return;
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      alert(t('popupBlocked'));
    }
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      navigator.clipboard.writeText(url).catch((e) => logger.warn('interactive url: clipboard write failed:', e));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const win = window.open(url, '_blank', 'noopener,noreferrer');
      if (!win) alert(t('popupBlocked'));
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      navigator.clipboard.writeText(url).catch((e) => logger.warn('interactive url: clipboard write failed:', e));
    }
  };

  return (
    <Tooltip title={t('urlTooltip')}>
      <Link
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
            handleCtrlClick(e);
          } else {
            handleClick(e);
          }
        }}
        onKeyDown={handleKeyDown}
        tabIndex={0}
        role="link"
        aria-label={t('urlAriaLabel')}
      >
        {url}
      </Link>
    </Tooltip>
  );
}
