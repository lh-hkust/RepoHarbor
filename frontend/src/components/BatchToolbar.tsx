import { Toolbar, Button, IconButton, Chip, Collapse, Box } from '@mui/material';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'; // VI-14: outlined family
import DeleteIcon from '@mui/icons-material/Delete';
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined'; // VI-14: outlined family
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove';
import { useConfig } from '../context/ConfigContext';

interface BatchToolbarProps {
  selectedCount: number;
  itemType: 'repo' | 'syncItem';
  onClearSelection: () => void;
  onRemoveFromDock?: () => void;
  onDeleteRepos?: () => void;
  onSyncRepos?: () => void;
  onPauseRepos?: () => void;
  onResumeRepos?: () => void;
  onPauseSyncItems?: () => void;
  onResumeSyncItems?: () => void;
  onMoveSyncItems?: () => void;
  onDeleteSyncItems?: () => void;
  onSyncSyncItems?: () => void;
}

export function BatchToolbar({
  selectedCount,
  itemType,
  onClearSelection,
  onRemoveFromDock,
  onDeleteRepos,
  onSyncRepos,
  onPauseRepos,
  onResumeRepos,
  onPauseSyncItems,
  onResumeSyncItems,
  onMoveSyncItems,
  onDeleteSyncItems,
  onSyncSyncItems,
}: BatchToolbarProps) {
  const { t } = useConfig();

  return (
    <Collapse in={selectedCount > 0}>
      <Toolbar
        variant="dense"
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 1,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          bgcolor: 'action.selected',
          borderBottom: 1,
          borderColor: 'divider',
          flexWrap: 'wrap',
          py: 1,
        }}
      >
        <Chip
          size="small"
          color="primary"
          label={itemType === 'repo'
            ? t('batchSelectedRepos').replace('{count}', String(selectedCount))
            : t('batchSelectedSyncItems').replace('{count}', String(selectedCount))}
        />

        {itemType === 'repo' && (
          <>
            {onSyncRepos && (
              <Button size="small" variant="outlined" startIcon={<SyncOutlinedIcon />} onClick={onSyncRepos}>
                {t('batchSyncRepos')}
              </Button>
            )}
            {onPauseRepos && (
              <Button size="small" variant="outlined" startIcon={<PauseIcon />} onClick={onPauseRepos}>
                {t('batchPauseRepos')}
              </Button>
            )}
            {onResumeRepos && (
              <Button size="small" variant="outlined" startIcon={<PlayArrowIcon />} onClick={onResumeRepos}>
                {t('batchResumeRepos')}
              </Button>
            )}
            {onRemoveFromDock && (
              <Button size="small" variant="outlined" startIcon={<RemoveCircleOutlineIcon />} onClick={onRemoveFromDock}>
                {t('batchRemoveFromDock')}
              </Button>
            )}
            {onDeleteRepos && (
              <Button size="small" variant="outlined" color="error" startIcon={<DeleteIcon />} onClick={onDeleteRepos}>
                {t('batchDeleteRepos')}
              </Button>
            )}
          </>
        )}

        {itemType === 'syncItem' && (
          <>
            {onSyncSyncItems && (
              <Button size="small" variant="outlined" startIcon={<SyncOutlinedIcon />} onClick={onSyncSyncItems}>
                {t('batchSyncItems')}
              </Button>
            )}
            {onPauseSyncItems && (
              <Button size="small" variant="outlined" startIcon={<PauseIcon />} onClick={onPauseSyncItems}>
                {t('batchPauseSyncItems')}
              </Button>
            )}
            {onResumeSyncItems && (
              <Button size="small" variant="outlined" startIcon={<PlayArrowIcon />} onClick={onResumeSyncItems}>
                {t('batchResumeSyncItems')}
              </Button>
            )}
            {onMoveSyncItems && (
              <Button size="small" variant="outlined" startIcon={<DriveFileMoveIcon />} onClick={onMoveSyncItems}>
                {t('batchMoveSyncItems')}
              </Button>
            )}
            {onDeleteSyncItems && (
              <Button size="small" variant="outlined" color="error" startIcon={<DeleteIcon />} onClick={onDeleteSyncItems}>
                {t('batchDeleteSyncItems')}
              </Button>
            )}
          </>
        )}

        <Box sx={{ flexGrow: 1 }} />

        <IconButton size="small" onClick={onClearSelection} aria-label={t('batchClearSelection')}>
          <CloseOutlinedIcon fontSize="small" />
        </IconButton>
      </Toolbar>
    </Collapse>
  );
}
