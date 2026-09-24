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
  useMediaQuery,
  useTheme,
} from '@mui/material';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';
import { FormField } from './shared/FormField';
import { generateNamingPreview } from '../utils/namingPreview';
import { usePathValidation } from '../hooks/usePathValidation';
import { logger } from '../utils/logger';

const KNOWN_VARS = ['owner', 'repo', 'branch', 'type', 'host'];

interface DockFormModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function DockFormModal({ open, onClose, onCreated }: DockFormModalProps) {
  const { t, refresh } = useConfig();
  const theme = useTheme();
  const isWide = useMediaQuery(theme.breakpoints.up('md'));

  const [dockName, setDockName] = useState('');
  const [dockPath, setDockPath] = useState('');
  const [dockStrategy, setDockStrategy] = useState('{owner}/{repo}/{type}');
  const [dockGroupName, setDockGroupName] = useState('');
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmNonEmpty, setConfirmNonEmpty] = useState<string | null>(null);
  const [namingWarnings, setNamingWarnings] = useState<string[]>([]);

  const { status: pathStatus } = usePathValidation(dockPath);

  useEffect(() => {
    if (!open) {
      setDockName('');
      setDockPath('');
      setDockStrategy('{owner}/{repo}/{type}');
      setDockGroupName('');
      setConfirmNonEmpty(null);
      setNamingWarnings([]);
    }
  }, [open]);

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
      const created = await api.createDock(dockName, dockPath, dockStrategy);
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

  const handleCreate = async () => {
    if (pathStatus === 'non_empty') {
      setConfirmNonEmpty(dockPath);
      return;
    }
    await doCreateDock();
  };

  const hasNamingErrors = namingWarnings.some(w => w !== 'separator' && w !== 'too_long');
  const createDisabled = !dockName || !dockPath || creating || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating' || hasNamingErrors;

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{t('addDock')}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'grid', gridTemplateColumns: isWide ? '1fr 1fr' : '1fr', gap: 2, mt: 1 }}>
            <FormField label={t('dockName')}>
              <TextField size="small" fullWidth value={dockName} onChange={e => setDockName(e.target.value)} disabled={creating} />
            </FormField>
            <FormField label={t('rootPath')}>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField size="small" fullWidth value={dockPath} onChange={e => setDockPath(e.target.value)} disabled={creating} />
                <Button variant="outlined" onClick={() => setShowFolderPicker(true)} startIcon={<FolderOutlined sx={{ fontSize: 20 }} />} disabled={creating}>{t('browse')}</Button>
              </Box>
              {pathStatus === 'validating' && <Typography variant="caption" color="text.secondary">{t('pathValidating')}</Typography>}
              {pathStatus === 'valid' && <Typography variant="caption" color="success.main">{t('pathAccessible')}</Typography>}
              {pathStatus === 'invalid' && <Typography variant="caption" color="error.main">{t('pathInvalid')}</Typography>}
              {pathStatus === 'drive_not_exist' && <Typography variant="caption" color="error.main">{t('pathDriveNotExist')}</Typography>}
              {pathStatus === 'non_empty' && <Typography variant="caption" color="warning.main">{t('directoryNotEmpty')}</Typography>}
            </FormField>
            <FormField label={t('namingStrategy')} helpText={t('namingStrategyHint')}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                <TextField size="small" fullWidth value={dockStrategy} onChange={e => setDockStrategy(e.target.value)} placeholder={t('settingsPlaceholderNamingStrategy')} disabled={creating} />
                {namingWarnings.length > 0 && namingWarnings.map(v => {
                  if (v === 'separator') return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategySeparator')}</Typography>;
                  if (v === 'too_long') return <Typography key={v} variant="caption" color="error.main">{t('namingStrategyTooLong')}</Typography>;
                  return <Typography key={v} variant="caption" color="warning.main">{t('namingStrategyUnknownVar').replace('{var}', `{${v}}`)}</Typography>;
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
              <TextField size="small" fullWidth value={dockGroupName} onChange={e => setDockGroupName(e.target.value)} disabled={creating} />
            </FormField>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={creating}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handleCreate} disabled={createDisabled}>
            {creating ? <CircularProgress size={20} color="inherit" /> : t('create')}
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

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={(path) => setDockPath(path)}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
    </>
  );
}
