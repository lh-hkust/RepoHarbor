import { Box, IconButton, Tooltip, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { logger } from '../utils/logger';

interface InteractiveUrlProps {
  url: string;
  maxWidth?: number | string;
}

export function InteractiveUrl({ url, maxWidth = 400 }: InteractiveUrlProps) {
  const { t } = useConfig();
  const { createNotification } = useNotifications();
  const isSafeUrl = /^https?:\/\//i.test(url);

  const notify = (message: string) => {
    createNotification('system_update', t('urlAriaLabel'), message);
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify(t('copiedToClipboard'));
    } catch (e) {
      logger.warn('interactive url: clipboard write failed:', e);
      notify(t('copyFailed'));
    }
  };

  const openUrl = () => {
    if (!isSafeUrl) return;
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      notify(t('popupBlocked'));
    }
  };

  const handleOpen = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    openUrl();
  };

  const handleCopy = (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    copyUrl();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openUrl();
    }
  };

  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, maxWidth: '100%' }}>
      <Tooltip title={url} placement="top">
        <Typography
          component="span"
          role="link"
          tabIndex={0}
          aria-label={t('urlAriaLabel')}
          onClick={handleOpen}
          onKeyDown={handleKeyDown}
          sx={{
            cursor: 'pointer',
            color: 'primary.main',
            maxWidth,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            '&:hover': { textDecoration: 'underline' },
            '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', borderRadius: 0.5 },
          }}
        >
          {url}
        </Typography>
      </Tooltip>
      <Tooltip title={t('copiedToClipboard')} placement="top">
        <IconButton
          size="small"
          onClick={handleCopy}
          aria-label={t('copiedToClipboard')}
          sx={{ p: 0.25, flexShrink: 0 }}
        >
          <ContentCopyIcon fontSize="small" />
        </IconButton>
      </Tooltip>
    </Box>
  );
}
