import { useState } from 'react';
import Tooltip from '@mui/material/Tooltip';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Box, Typography, Button, Chip } from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'; // VI-14: outlined family
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';

interface ErrorCellProps {
  message: string | null;
  category: string | null;
}

export function ErrorCell({ message, category }: ErrorCellProps) {
  const { t } = useConfig();
  const [open, setOpen] = useState(false);

  if (!message) {
    return category
      ? <Chip size="small" color="warning" label={category} />
      : <Typography variant="caption" color="text.secondary">—</Typography>;
  }

  const isLong = message.length > 500;

  return (
    <>
      <Tooltip title={isLong ? t('clickToViewDetails') : message} arrow>
        <Box
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, cursor: isLong ? 'pointer' : 'default' }}
          onClick={() => isLong && setOpen(true)}
        >
          <InfoOutlinedIcon fontSize="small" />
          <Typography variant="caption" color="text.secondary" sx={{ maxWidth: t => t.spacing(37.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {message}
          </Typography>
        </Box>
      </Tooltip>
      {isLong && (
        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>{t('errorDetails')}</DialogTitle>
          <DialogContent>
            <Box component="pre" sx={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflow: 'auto', maxHeight: '60vh', m: 0 }}>
              {message}
            </Box>
          </DialogContent>
          <DialogActions>
            <Button size="small" onClick={() => navigator.clipboard.writeText(message).catch((e) => logger.warn('error cell: clipboard write failed:', e))}>
              {t('copy')}
            </Button>
            <Button size="small" onClick={() => setOpen(false)}>
              {t('close')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
