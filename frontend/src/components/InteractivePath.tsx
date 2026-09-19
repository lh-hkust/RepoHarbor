import { useConfig } from '../context/ConfigContext';
import { Button, Tooltip } from '@mui/material';
import { logger } from '../utils/logger';

export function InteractivePath({ path, exists = true }: { path: string; exists?: boolean }) {
  const { t } = useConfig();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(path);
    } catch (e) {
      logger.warn('interactive path: clipboard write failed:', e);
    }
  };

  const handleOpen = async () => {
    if (!exists) {
      alert(t('pathNotExist'));
      return;
    }
    try {
      const res = await fetch('/api/fs/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      if (res.status === 404) alert(t('pathNotExist'));
      else if (res.status === 403) alert(t('pathNotAllowed'));
      else if (!res.ok) alert(t('openFolderFailed'));
    } catch (e) {
      logger.warn('interactive path: open folder failed:', e);
      alert(t('openFolderFailed'));
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    handleCopy();
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      handleOpen();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCopy();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      handleOpen();
    }
  };

  return (
    <Tooltip title={exists ? t('pathTooltip') : t('pathNotExist')}>
      <Button
        variant="text"
        size="small"
        onClick={(e) => {
          if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
            handleCtrlClick(e);
          } else {
            handleClick(e);
          }
        }}
        onKeyDown={handleKeyDown}
        aria-label={t('pathAriaLabel')}
        sx={{ color: !exists ? 'text.disabled' : 'inherit', textTransform: 'none' }}
      >
        {path}
      </Button>
    </Tooltip>
  );
}
