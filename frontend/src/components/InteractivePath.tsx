import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { logger } from '../utils/logger';
import { mergeLanHeaders } from '../lan/lanSession';

export function InteractivePath({ path, exists = true }: { path: string; exists?: boolean }) {
  const { t } = useConfig();
  const { createNotification } = useNotifications();

  const notify = (message: string) => {
    createNotification('system_update', t('pathAriaLabel'), message);
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(path);
      notify(t('copiedToClipboard'));
    } catch (e) {
      logger.warn('interactive path: clipboard write failed:', e);
      notify(t('copyFailed'));
    }
  };

  const openFolder = async () => {
    if (!exists) {
      notify(t('pathNotExist'));
      return;
    }
    if (path.includes('..') || path.includes('\0')) {
      notify(t('pathNotAllowed'));
      return;
    }
    try {
      const res = await fetch('/api/fs/open', {
        method: 'POST',
        headers: mergeLanHeaders(),
        body: JSON.stringify({ path }),
      });
      if (res.status === 404) notify(t('pathNotExist'));
      else if (res.status === 403) notify(t('pathNotAllowed'));
      else if (!res.ok) notify(t('openFolderFailed'));
    } catch (e) {
      logger.warn('interactive path: open folder failed:', e);
      notify(t('openFolderFailed'));
    }
  };

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    openFolder();
  };

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    copyPath();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openFolder();
    }
  };

  return (
    <Tooltip title={exists ? t('pathOpenTooltip') : t('pathNotExist')}>
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
        <Typography
          component="span"
          role="link"
          tabIndex={0}
          aria-label={t('pathAriaLabel')}
          onClick={handleOpen}
          onKeyDown={handleKeyDown}
          sx={{
            cursor: 'pointer',
            color: !exists ? 'text.disabled' : 'inherit',
            '&:hover': { textDecoration: 'underline' },
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', borderRadius: 0.5 },
          }}
        >
          {path}
        </Typography>
        <IconButton
          size="small"
          onClick={handleCopy}
          aria-label={t('copiedToClipboard')}
          sx={{ p: 0.25 }}
        >
          <ContentCopyIcon fontSize="small" />
        </IconButton>
      </Box>
    </Tooltip>
  );
}
