import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import CheckCircleOutlineOutlined from '@mui/icons-material/CheckCircleOutlineOutlined';
import { api } from '../../../api';
import type { DockListItem, Destination, NewDestination } from '../../../domain';
import { FormField } from '../../shared/FormField';
import { FolderPickerModal } from '../../FolderPickerModal';
import { useConfig } from '../../../context/ConfigContext';

export function StorageStep({
  itemId,
  justCreated,
  onFinish,
  docks,
  onToast,
  primaryPath,
  localPathOverride,
  onLocalPathOverrideChange,
}: {
  itemId: string | null;
  justCreated: boolean;
  onFinish: () => void;
  docks: DockListItem[];
  onToast: (t: { message: string; type: 'success' | 'error' | 'warning' }) => void;
  primaryPath: string | null;
  localPathOverride: string;
  onLocalPathOverrideChange: (v: string) => void;
}) {
  const { t } = useConfig();
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [destLoading, setDestLoading] = useState(false);
  const [destError, setDestError] = useState<string | null>(null);
  const [destSubmitting, setDestSubmitting] = useState(false);
  const [showDestForm, setShowDestForm] = useState(false);
  const [showDestSection, setShowDestSection] = useState(true);
  const [editingDest, setEditingDest] = useState<Destination | null>(null);
  const [destDeleteTarget, setDestDeleteTarget] = useState<Destination | null>(null);
  const [destName, setDestName] = useState('');
  const [destMode, setDestMode] = useState('symlink');
  const [destRootId, setDestRootId] = useState('');
  const [destFolderGroup, setDestFolderGroup] = useState('');
  const [destNameError, setDestNameError] = useState('');
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  useEffect(() => {
    if (!itemId) return;
    let cancelled = false;
    setDestLoading(true);
    api
      .listDestinations(itemId)
      .then((d) => {
        if (!cancelled) setDestinations(d);
      })
      .catch(() => {
        if (!cancelled) setDestError(t('destinationFetchError'));
      })
      .finally(() => {
        if (!cancelled) setDestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [itemId, t]);

  const resetDestForm = () => {
    setDestName('');
    setDestMode('symlink');
    setDestRootId('');
    setDestFolderGroup('');
    setDestNameError('');
    setEditingDest(null);
  };

  const handleEditDest = (dest: Destination) => {
    setEditingDest(dest);
    setDestName(dest.destination_name);
    setDestMode(dest.mode);
    setDestRootId(dest.root_id);
    setDestFolderGroup(dest.folder_group);
    setDestNameError('');
    setShowDestForm(true);
  };

  const handleDestSubmit = async () => {
    if (!itemId) return;
    if (!destName.trim()) {
      setDestNameError(t('destinationNameRequired'));
      return;
    }
    if (!editingDest && destinations.some((d) => d.destination_name === destName.trim())) {
      setDestNameError(t('destinationNameDuplicate'));
      return;
    }
    setDestSubmitting(true);
    try {
      const data: NewDestination = {
        root_id: destRootId,
        folder_group: destFolderGroup,
        destination_name: destName.trim(),
        mode: destMode,
      };
      if (editingDest) {
        await api.updateDestination(itemId, editingDest.id, data);
      } else {
        await api.createDestination(itemId, data);
      }
      const updated = await api.listDestinations(itemId);
      setDestinations(updated);
      setShowDestForm(false);
      resetDestForm();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({
        message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`,
        type: 'error',
      });
    } finally {
      setDestSubmitting(false);
    }
  };

  const handleDestDelete = async () => {
    if (!itemId || !destDeleteTarget) return;
    setDestSubmitting(true);
    try {
      await api.deleteDestination(itemId, destDeleteTarget.id);
      const updated = await api.listDestinations(itemId);
      setDestinations(updated);
      setDestDeleteTarget(null);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({
        message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`,
        type: 'error',
      });
    } finally {
      setDestSubmitting(false);
    }
  };

  const openAddDestForm = () => {
    setEditingDest(null);
    resetDestForm();
    setShowDestForm(true);
  };

  // Enter inside the inline destination form submits that destination, not
  // the enclosing item wizard form (stopPropagation keeps the wizard intact).
  const submitDestOnEnter = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    void handleDestSubmit();
  };

  return (
    <>
      {justCreated && (
        <Alert severity="success" sx={{ mb: 2 }} icon={<CheckCircleOutlineOutlined />}>
          <Typography variant="subtitle2" component="div">
            {t('syncItemCreated')}
          </Typography>
          <Typography variant="body2">{t('createdSuccessHint')}</Typography>
          <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
            <Button size="small" variant="outlined" color="inherit" onClick={openAddDestForm}>
              {t('createdConfigureDestinations')}
            </Button>
            <Button size="small" variant="contained" color="success" onClick={onFinish}>
              {t('done')}
            </Button>
          </Box>
        </Alert>
      )}

      <Box sx={{ mb: 2 }}>
        <FormField label={t('primaryPathLabel')} helpText={t('primaryPathHint')}>
          <Typography
            variant="body2"
            sx={{
              p: 1,
              bgcolor: 'custom.surface2',
              borderRadius: 1,
              wordBreak: 'break-all',
              minHeight: 40,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            {primaryPath || t('primaryPathUnavailable')}
          </Typography>
        </FormField>
      </Box>

      <Box sx={{ mb: 2 }}>
        <FormField label={t('localPathOverride')} helpText={t('localPathOverrideHint')}>
          <TextField
            fullWidth
            placeholder=""
            value={localPathOverride}
            onChange={(e) => onLocalPathOverrideChange(e.target.value)}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      onClick={() => setShowFolderPicker(true)}
                      aria-label={t('selectFolder')}
                      edge="end"
                      size="small"
                    >
                      <FolderOpenOutlined />
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
        </FormField>
      </Box>

      <Box sx={{ mt: 2 }}>
        <Box
          sx={{ display: 'flex', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}
          onClick={() => setShowDestSection(!showDestSection)}
          role="button"
          tabIndex={0}
          aria-expanded={showDestSection}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowDestSection(!showDestSection);
            }
          }}
        >
          <Typography variant="subtitle2" sx={{ flex: 1 }}>
            {t('destinationAdditional')}
          </Typography>
          <IconButton
            size="small"
            disabled={!itemId}
            aria-label={showDestSection ? t('collapse') : t('expand')}
          >
            <ExpandMoreOutlined
              sx={{
                transform: showDestSection ? 'rotate(180deg)' : 'rotate(0deg)',
                transition: 'transform 0.2s',
              }}
            />
          </IconButton>
        </Box>
        <Collapse in={showDestSection}>
          <Box sx={{ pt: 1 }}>
            {!itemId ? (
              <Typography color="text.secondary" variant="body2">
                {t('destinationSaveFirst')}
              </Typography>
            ) : destLoading ? (
              <CircularProgress size={24} />
            ) : destError ? (
              <Alert
                severity="error"
                action={
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => {
                      if (!itemId) return;
                      setDestError(null);
                      setDestLoading(true);
                      api
                        .listDestinations(itemId)
                        .then(setDestinations)
                        .catch(() => setDestError(t('destinationFetchError')))
                        .finally(() => setDestLoading(false));
                    }}
                  >
                    {t('retry')}
                  </Button>
                }
              >
                {destError}
              </Alert>
            ) : (
              <>
                {destinations.length === 0 ? (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography color="text.secondary" variant="body2">
                      {t('destinationEmpty')}
                    </Typography>
                    <Button size="small" startIcon={<AddOutlined />} onClick={openAddDestForm}>
                      {t('destinationAdd')}
                    </Button>
                  </Box>
                ) : (
                  <>
                    {destinations.map((dest) => {
                      const dock = docks.find((d) => d.id === dest.root_id);
                      return (
                        <Box
                          key={dest.id}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            py: 0.5,
                            px: 1,
                            borderRadius: 1,
                            '&:hover': { bgcolor: 'action.hover' },
                          }}
                        >
                          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                            <Typography variant="body2">{dest.destination_name}</Typography>
                            <Chip label={dest.mode} size="small" />
                            {dock && (
                              <Typography variant="caption" color="text.secondary">
                                {dock.name}
                              </Typography>
                            )}
                          </Box>
                          <Box>
                            <IconButton
                              size="small"
                              onClick={() => handleEditDest(dest)}
                              disabled={destSubmitting}
                            >
                              <EditOutlined />
                            </IconButton>
                            <IconButton
                              size="small"
                              onClick={() => setDestDeleteTarget(dest)}
                              disabled={destSubmitting}
                            >
                              <DeleteOutlined />
                            </IconButton>
                          </Box>
                        </Box>
                      );
                    })}
                    <Button
                      size="small"
                      startIcon={<AddOutlined />}
                      onClick={openAddDestForm}
                      sx={{ mt: 1 }}
                    >
                      {t('destinationAdd')}
                    </Button>
                  </>
                )}
                {showDestForm && (
                  <Box
                    sx={{
                      border: 1,
                      borderColor: 'divider',
                      borderRadius: 1,
                      p: 2,
                      mt: 1,
                      bgcolor: 'custom.surface2',
                    }}
                  >
                    <TextField
                      label={t('destinationName')}
                      value={destName}
                      onChange={(e) => {
                        setDestName(e.target.value);
                        setDestNameError('');
                      }}
                      onKeyDown={submitDestOnEnter}
                      error={!!destNameError}
                      helperText={destNameError}
                      fullWidth
                      sx={{ mb: 2 }}
                    />
                    <FormControl fullWidth sx={{ mb: 2 }}>
                      <InputLabel>{t('destinationMode')}</InputLabel>
                      <Select
                        value={destMode}
                        onChange={(e) => setDestMode(e.target.value)}
                        label={t('destinationMode')}
                      >
                        <MenuItem value="symlink">{t('destinationModeSymlink')}</MenuItem>
                        <MenuItem value="copy">{t('destinationModeCopy')}</MenuItem>
                      </Select>
                    </FormControl>
                    <FormControl fullWidth sx={{ mb: 2 }}>
                      <InputLabel>{t('destinationSelectDock')}</InputLabel>
                      <Select
                        value={destRootId}
                        onChange={(e) => setDestRootId(e.target.value)}
                        displayEmpty
                        label={t('destinationSelectDock')}
                      >
                        <MenuItem value="" disabled>
                          {t('destinationSelectDock')}
                        </MenuItem>
                        {docks.map((d) => (
                          <MenuItem key={d.id} value={d.id}>
                            {d.name}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                    <TextField
                      label={t('destinationFolderGroup')}
                      value={destFolderGroup}
                      onChange={(e) => setDestFolderGroup(e.target.value)}
                      onKeyDown={submitDestOnEnter}
                      fullWidth
                      sx={{ mb: 2 }}
                    />
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      <Button
                        variant="contained"
                        size="small"
                        onClick={handleDestSubmit}
                        disabled={destSubmitting}
                      >
                        {editingDest ? t('save') : t('destinationAdd')}
                      </Button>
                      <Button
                        size="small"
                        onClick={() => {
                          setShowDestForm(false);
                          resetDestForm();
                        }}
                        disabled={destSubmitting}
                      >
                        {t('cancel')}
                      </Button>
                    </Box>
                  </Box>
                )}
              </>
            )}
          </Box>
        </Collapse>
      </Box>

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={(path) => {
            onLocalPathOverrideChange(path);
            setShowFolderPicker(false);
          }}
          onClose={() => setShowFolderPicker(false)}
        />
      )}

      <Dialog
        open={!!destDeleteTarget}
        onClose={() => setDestDeleteTarget(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{t('destinationDeleteConfirm')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('destinationDeleteConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDestDeleteTarget(null)}>{t('cancel')}</Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleDestDelete}
            disabled={destSubmitting}
          >
            {t('delete')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
