import { useState, useEffect } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { TextField, Button, Box, Typography, FormControl, InputLabel, Select, MenuItem, Alert, Chip } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Dock } from '../domain';
import { validateGitUrl, detectPlatform, isKnownPlatformHost } from '../utils/urlValidation';
import { logger } from '../utils/logger';

export function RepositoryModal({ onClose, onToast }: { onClose: () => void; onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, refreshRepositories, docks } = useConfig();
  const [url, setUrl] = useState('');
  const [selectedDockId, setSelectedDockId] = useState('');
  const [pathConflictError, setPathConflictError] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [detectedHostname, setDetectedHostname] = useState<string | null>(null);
  const [showGitlabPrompt, setShowGitlabPrompt] = useState(false);
  const [gitlabInstances, setGitlabInstances] = useState<string[]>([]);
  const [addingGitlabHost, setAddingGitlabHost] = useState(false);

  useEffect(() => {
    api.getSettings().then(s => {
      setGitlabInstances(s.gitlab_instances || []);
    }).catch(e => {
      logger.warn('repository modal: failed to load gitlab instances:', e);
    });
  }, []);

  function validateUrl(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const result = validateGitUrl(trimmed, {
      urlNoNewlines: t('urlNoNewlines'),
      urlInvalidSsh: t('urlInvalidSsh'),
      urlInvalidFormat: t('urlInvalidFormat'),
      urlInvalidStructure: t('urlInvalidStructure'),
      urlTooLong: t('urlTooLong'),
      urlInvalidHostname: t('urlInvalidHostname'),
    });
    if (result.error) return result.error;
    if (result.hostname) {
      setDetectedHostname(result.hostname);
      const platform = detectPlatform(result.hostname);
      const isKnown = isKnownPlatformHost(result.hostname);
      const isConfiguredGitlab = gitlabInstances.includes(result.hostname);
      if (!isKnown && platform !== 'gitlab' && !isConfiguredGitlab) {
        setShowGitlabPrompt(true);
      } else {
        setShowGitlabPrompt(false);
      }
    }
    return null;
  }

  const handleAddGitlabHost = async () => {
    if (!detectedHostname) return;
    setAddingGitlabHost(true);
    try {
      const currentSettings = await api.getSettings();
      const instances = currentSettings.gitlab_instances || [];
      if (!instances.includes(detectedHostname)) {
        const updated = [...instances, detectedHostname];
        await api.updateSettings({ gitlab_instances: updated } as Record<string, unknown>);
        setGitlabInstances(updated);
      }
      setShowGitlabPrompt(false);
      onToast({ message: t('gitlabHostAdded'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('gitlabHostAddFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setAddingGitlabHost(false);
  };

  useEffect(() => {
    if (docks.length > 0 && !selectedDockId) setSelectedDockId(docks[0].id);
  }, [docks, selectedDockId]);

  useEffect(() => { setPathConflictError(null); }, [url]);
  useEffect(() => { setUrlError(null); setShowGitlabPrompt(false); }, [url]);

  const handleAdd = async () => {
    if (!url) return;
    const error = validateUrl(url);
    if (error) {
      setUrlError(error);
      return;
    }
    const trimmedUrl = url.trim();
    if (!selectedDockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    try {
      const repo = await api.createRepository(trimmedUrl);
      await api.addRepoToDock(selectedDockId, repo.id, true);
      await refreshRepositories();
      onToast({ message: t('repositoryAdded'), type: 'success' });
      onClose();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('Path conflict')) {
        setPathConflictError(msg);
      } else {
        onToast({ message: `${t('syncFailed')}: ${msg}`, type: 'error' });
      }
    }
  };

  return (
    <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('addRepository')}</DialogTitle>
      <DialogContent>
        <Box sx={{ mb: 2 }}>
          <TextField
            fullWidth
            label={t('repositoryUrl')}
            placeholder={t('repositoryUrlPlaceholder')}
            value={url}
            onChange={e => { setUrl(e.target.value); setUrlError(null); }}
            onKeyDown={e => { if (e.key === 'Enter' && url) handleAdd(); }}
            error={!!urlError}
            helperText={urlError ?? undefined}
          />
        </Box>
        {showGitlabPrompt && detectedHostname && (
          <Box sx={{ mb: 2 }}>
            <Alert
              severity="info"
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={handleAddGitlabHost}
                  disabled={addingGitlabHost}
                >
                  {addingGitlabHost ? t('adding') : t('addAsGitlab')}
                </Button>
              }
            >
              {t('selfHostedGitlabPrompt').replace('{host}', detectedHostname)}
            </Alert>
          </Box>
        )}
        {detectedHostname && (
          <Box sx={{ mb: 2 }}>
            <Chip size="small" variant="outlined" label={detectedHostname} />
          </Box>
        )}
        <Box sx={{ mb: 2 }}>
          {docks.length > 0 ? (
            <FormControl fullWidth>
              <InputLabel>{t('selectDock')}</InputLabel>
              <Select
                value={selectedDockId}
                label={t('selectDock')}
                onChange={e => setSelectedDockId(e.target.value)}
              >
                {docks.map((d: Dock) => (
                  <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
          ) : (
            <Typography variant="caption" color="text.secondary">{t('noDocksAvailable')}</Typography>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {t('selectDockHint')}
          </Typography>
        </Box>
        {pathConflictError && (
          <Box sx={{ mt: 2, color: 'error.main' }}>
            <Typography variant="body2" component="strong">{t('pathConflictDetected')}</Typography>
            <Typography variant="body2" sx={{ mt: 1 }}>{t('pathConflictHint')}</Typography>
            <Typography component="code" variant="fontMono" sx={{ display: 'block', mt: 1, fontSize: '0.875rem' }}>
              {pathConflictError}
            </Typography>
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button variant="contained" onClick={handleAdd} disabled={!url || !selectedDockId || !!urlError}>{t('add')}</Button>
      </DialogActions>
    </Dialog>
  );
}
