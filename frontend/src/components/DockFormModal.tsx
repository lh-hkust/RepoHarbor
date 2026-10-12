import { useState, useEffect, useMemo } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  TextField,
  Alert,
  CircularProgress,
  FormHelperText,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';
import { DockEditPreviewModal } from './DockEditPreviewModal';
import { FormField } from './shared/FormField';
import { generateNamingPreview } from '../utils/namingPreview';
import { usePathValidation } from '../hooks/usePathValidation';
import { logger } from '../utils/logger';
import type { DockListItem, DockEditPreview } from '../domain';

const KNOWN_VARS = ['owner', 'repo', 'branch', 'type', 'host'];

interface DockFormModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  editDock?: DockListItem | null;
}

export function DockFormModal({ open, onClose, onCreated, editDock }: DockFormModalProps) {
  const { t, refresh, docks } = useConfig();
  const theme = useTheme();
  const isWide = useMediaQuery(theme.breakpoints.up('md'));

  const [dockName, setDockName] = useState('');
  const [dockPath, setDockPath] = useState('');
  const [dockStrategy, setDockStrategy] = useState('{owner}/{repo}/{type}');
  const [dockGroupName, setDockGroupName] = useState('');
  const [dockDefaultProxy, setDockDefaultProxy] = useState('');
  const [dockDefaultSyncFrequency, setDockDefaultSyncFrequency] = useState('');
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmNonEmpty, setConfirmNonEmpty] = useState<string | null>(null);
  const [namingWarnings, setNamingWarnings] = useState<string[]>([]);
  const [editPreview, setEditPreview] = useState<DockEditPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const { status: pathStatus } = usePathValidation(dockPath);

  const isEditMode = !!editDock;

  useEffect(() => {
    if (open) {
      if (editDock) {
        setDockName(editDock.name);
        setDockPath(editDock.root_path);
        setDockStrategy(editDock.naming_strategy);
        setDockGroupName(editDock.group_name || '');
        setDockDefaultProxy(editDock.default_proxy || '');
        setDockDefaultSyncFrequency(editDock.default_sync_frequency || '');
      } else {
        setDockName('');
        setDockPath('');
        setDockStrategy('{owner}/{repo}/{type}');
        setDockGroupName('');
        setDockDefaultProxy('');
        setDockDefaultSyncFrequency('');
      }
      setConfirmNonEmpty(null);
      setNamingWarnings([]);
      setEditPreview(null);
    }
  }, [open, editDock]);

  useEffect(() => {
    if (!dockStrategy) { setNamingWarnings([]); return; }
    const warnings: string[] = [];
    const matches = dockStrategy.match(/\{(\w+)\}/g) || [];
    const unknown = matches.map(m => m.slice(1, -1)).filter(v => !KNOWN_VARS.includes(v)).filter((v, i, arr) => arr.indexOf(v) === i);
    warnings.push(...unknown);
    if (/[\\]/.test(dockStrategy)) warnings.push('separator');
    if (dockStrategy.length > 200) warnings.push('too_long');
    setNamingWarnings(warnings);
  }, [dockStrategy]);

  const namingPreview = useMemo(() => {
    if (!dockStrategy) return '';
    return generateNamingPreview(dockStrategy, dockPath || undefined);
  }, [dockStrategy, dockPath]);

  const doCreateDock = async () => {
    setCreating(true);
    try {
      const created = await api.createDock(dockName, dockPath, dockStrategy, dockDefaultProxy, dockDefaultSyncFrequency);
      if (dockGroupName && created.id) {
        await api.updateDock(created.id, { group_name: dockGroupName });
      }
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('dockCreated'), type: 'success' },
      }));
      onCreated();
      onClose();
    } catch (e) {
      logger.error('dock-form-modal: failed to create dock:', e);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: e instanceof Error ? e.message : String(e), type: 'error' },
      }));
    } finally {
      setCreating(false);
    }
  };

  const doUpdateDock = async () => {
    if (!editDock) return;
    setCreating(true);
    try {
      await api.updateDock(editDock.id, {
        name: dockName,
        root_path: dockPath,
        naming_strategy: dockStrategy,
        group_name: dockGroupName || null,
        default_proxy: dockDefaultProxy || null,
        default_sync_frequency: dockDefaultSyncFrequency || null,
      });
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('dockUpdated'), type: 'success' },
      }));
      onCreated();
      onClose();
    } catch (e) {
      logger.error('dock-form-modal: failed to update dock:', e);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: e instanceof Error ? e.message : String(e), type: 'error' },
      }));
    } finally {
      setCreating(false);
    }
  };

  const handleSubmit = async () => {
    if (isEditMode && editDock) {
      const rootChanged = dockPath !== editDock.root_path;
      const namingChanged = dockStrategy !== editDock.naming_strategy;
      if (rootChanged || namingChanged) {
        setPreviewLoading(true);
        try {
          const preview = await api.dockEditPreview(editDock.id, dockPath, dockStrategy);
          setEditPreview(preview);
        } catch (e) {
          window.dispatchEvent(new CustomEvent('repoharbor-toast', {
            detail: { message: e instanceof Error ? e.message : String(e), type: 'error' },
          }));
        }
        setPreviewLoading(false);
        return;
      }
      await doUpdateDock();
    } else {
      if (pathStatus === 'non_empty') {
        setConfirmNonEmpty(dockPath);
        return;
      }
      await doCreateDock();
    }
  };

  const handleEditPreviewDone = () => {
    setEditPreview(null);
    onCreated();
    onClose();
    refresh();
    window.dispatchEvent(new CustomEvent('repoharbor-toast', {
      detail: { message: t('dockUpdated'), type: 'success' },
    }));
  };

  const hasNamingErrors = namingWarnings.some(w => w !== 'separator' && w !== 'too_long');
  const isDuplicateName = useMemo(() => {
    const trimmed = dockName.trim().toLowerCase();
    if (!trimmed) return false;
    return docks.some(d => d.name.trim().toLowerCase() === trimmed && d.id !== editDock?.id);
  }, [docks, dockName, editDock]);
  const submitDisabled = !dockName || !dockPath || creating || previewLoading || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating' || hasNamingErrors || isDuplicateName;

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{isEditMode ? t('editDock') : t('addDock')}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, mt: 1 }}>
            <FormField label={t('dockName')}>
              <TextField size="small" fullWidth value={dockName} onChange={e => setDockName(e.target.value)} disabled={creating || previewLoading} error={isDuplicateName} />
              {isDuplicateName && <FormHelperText error>{t('dockNameDuplicate')}</FormHelperText>}
            </FormField>
            <FormField label={t('rootPath')}>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField size="small" fullWidth value={dockPath} onChange={e => setDockPath(e.target.value)} disabled={creating || previewLoading} />
                <Button variant="outlined" onClick={() => setShowFolderPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />} disabled={creating || previewLoading}>{t('browse')}</Button>
              </Box>
              {pathStatus === 'validating' && <FormHelperText>{t('pathValidating')}</FormHelperText>}
              {pathStatus === 'valid' && <FormHelperText sx={{ color: 'success.main' }}>{t('pathAccessible')}</FormHelperText>}
              {pathStatus === 'invalid' && <FormHelperText error>{t('pathInvalid')}</FormHelperText>}
              {pathStatus === 'drive_not_exist' && <FormHelperText error>{t('pathDriveNotExist')}</FormHelperText>}
              {pathStatus === 'non_empty' && <FormHelperText sx={{ color: 'warning.main' }}>{t('directoryNotEmpty')}</FormHelperText>}
            </FormField>
            <FormField label={t('namingStrategy')} helpText={t('namingStrategyHint')}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                <TextField size="small" fullWidth value={dockStrategy} onChange={e => setDockStrategy(e.target.value)} placeholder={t('settingsPlaceholderNamingStrategy')} disabled={creating || previewLoading} />
                {namingWarnings.length > 0 && namingWarnings.map(v => {
                  if (v === 'separator') return <FormHelperText key={v} sx={{ color: 'warning.main' }}>{t('namingStrategySeparator')}</FormHelperText>;
                  if (v === 'too_long') return <FormHelperText key={v} error>{t('namingStrategyTooLong')}</FormHelperText>;
                  return <FormHelperText key={v} sx={{ color: 'warning.main' }}>{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</FormHelperText>;
                })}
                {namingPreview && (
                  <Box sx={{ mt: 0.25 }}>
                    <Typography variant="caption" sx={{ opacity: 0.7 }}>{t('namingPathPreview')}: </Typography>
                    <Box component="code" sx={{ fontFamily: 'monospace', bgcolor: 'action.hover', px: 0.5, py: 0.5, borderRadius: 0.5, fontSize: '0.875rem' }}>{namingPreview}</Box>
                    <Typography variant="caption" sx={{ opacity: 0.5, ml: 0.5 }}>({t('namingPreviewExample')})</Typography>
                  </Box>
                )}
              </Box>
            </FormField>
            <FormField label={t('dockGroupName')} helpText={t('dockGroupNameHint')}>
              <TextField size="small" fullWidth value={dockGroupName} onChange={e => setDockGroupName(e.target.value)} disabled={creating || previewLoading} />
            </FormField>
            <FormField label={t('dockDefaultProxy')}>
              <TextField size="small" fullWidth value={dockDefaultProxy} onChange={e => setDockDefaultProxy(e.target.value)} placeholder={t('dockDefaultProxyPlaceholder')} disabled={creating || previewLoading} />
            </FormField>
            <FormField label={t('dockDefaultSyncFrequency')} helpText={t('dockDefaultSyncFrequencyHint')}>
              <TextField size="small" fullWidth value={dockDefaultSyncFrequency} onChange={e => setDockDefaultSyncFrequency(e.target.value)} disabled={creating || previewLoading} />
            </FormField>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={creating || previewLoading}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handleSubmit} disabled={submitDisabled}>
            {creating ? <CircularProgress size={20} color="inherit" /> : previewLoading ? <CircularProgress size={20} color="inherit" /> : isEditMode ? (dockPath !== editDock?.root_path || dockStrategy !== editDock?.naming_strategy ? t('previewChanges') : t('save')) : t('create')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmNonEmpty !== null} onClose={() => setConfirmNonEmpty(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('nonEmptyConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mb: 2 }}>
            {t('nonEmptyConfirmMessage').replace('{path}', confirmNonEmpty || '')}
          </Alert>
          {namingWarnings.length > 0 && namingWarnings.map(v => {
            if (v === 'separator') return <Alert key={v} severity="warning" sx={{ mb: 1 }}>{t('namingStrategySeparator')}</Alert>;
            if (v === 'too_long') return <Alert key={v} severity="error" sx={{ mb: 1 }}>{t('namingStrategyTooLong')}</Alert>;
            return <Alert key={v} severity="warning" sx={{ mb: 1 }}>{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</Alert>;
          })}
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end', mt: 1 }}>
            <Button onClick={() => setConfirmNonEmpty(null)} disabled={creating}>{t('cancel')}</Button>
            <Button variant="contained" onClick={async () => {
              setConfirmNonEmpty(null);
              await doCreateDock();
            }} disabled={creating}>{t('confirm')}</Button>
          </Box>
        </DialogContent>
      </Dialog>

      {editPreview && editDock && (
        <DockEditPreviewModal
          preview={editPreview}
          dockId={editDock.id}
          patch={{ name: dockName, root_path: dockPath, naming_strategy: dockStrategy, group_name: dockGroupName || null, default_proxy: dockDefaultProxy || null, default_sync_frequency: dockDefaultSyncFrequency || null }}
          onDone={handleEditPreviewDone}
          onClose={() => setEditPreview(null)}
        />
      )}

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={(path) => setDockPath(path)}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
    </>
  );
}