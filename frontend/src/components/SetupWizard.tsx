import { useState } from 'react';
import { Dialog, DialogContent, Typography, Box, TextField, Button, Stepper, Step, StepLabel } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { t } = useConfig();
  const [step, setStep] = useState(0);
  const [storagePath, setStoragePath] = useState('C:\\RepoMirror');
  const [dockName, setDockName] = useState('Default');
  const [dockPath, setDockPath] = useState('C:\\RepoMirror\\default');
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [showDockFolderPicker, setShowDockFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);

  const handleFinish = async () => {
    setCreating(true);
    try {
      await api.createDock(dockName, dockPath);
      await api.updateSettings({ wizard_completed: 'true' });
      onComplete();
    } catch {}
    setCreating(false);
  };

  return (
    <>
      <Dialog open={true} onClose={() => {}} disableEscapeKeyDown maxWidth="sm" fullWidth>
        <DialogContent>
          <Stepper activeStep={step} sx={{ mb: 3 }}>
            <Step><StepLabel>{t('wizardWelcome')}</StepLabel></Step>
            <Step><StepLabel>{t('wizardStoragePath')}</StepLabel></Step>
            <Step><StepLabel>{t('wizardCreateDock')}</StepLabel></Step>
            <Step><StepLabel>{t('wizardGetStarted')}</StepLabel></Step>
          </Stepper>

          {step === 0 && (
            <>
              <Typography variant="h6">{t('wizardWelcome')}</Typography>
              <Typography color="text.secondary" sx={{ mt: 1.5 }}>{t('wizardWelcomeDesc')}</Typography>
              <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
                <Button variant="contained" onClick={() => setStep(1)}>{t('wizardNext')}</Button>
              </Box>
            </>
          )}

          {step === 1 && (
            <>
              <Typography variant="h6">{t('wizardStoragePath')}</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <TextField size="small" value={storagePath} onChange={e => setStoragePath(e.target.value)} />
                  <Button variant="outlined" onClick={() => setShowFolderPicker(true)}>...</Button>
                </Box>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
                <Button variant="outlined" onClick={() => setStep(0)}>{t('wizardBack')}</Button>
                <Button variant="contained" onClick={() => {
                  if (!dockPath || dockPath === 'C:\\RepoMirror\\default') {
                    setDockPath(storagePath + '\\default');
                  }
                  setStep(2);
                }}>{t('wizardNext')}</Button>
              </Box>
            </>
          )}

          {step === 2 && (
            <>
              <Typography variant="h6">{t('wizardCreateDock')}</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
                <Typography component="label" variant="body2" sx={{ minWidth: 100, flexShrink: 0 }}>{t('wizardDockName')}</Typography>
                <TextField size="small" value={dockName} onChange={e => setDockName(e.target.value)} />
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
                <Typography component="label" variant="body2" sx={{ minWidth: 100, flexShrink: 0 }}>{t('wizardDockPath')}</Typography>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <TextField size="small" value={dockPath} onChange={e => setDockPath(e.target.value)} />
                  <Button variant="outlined" onClick={() => setShowDockFolderPicker(true)}>...</Button>
                </Box>
              </Box>
              <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
                <Button variant="outlined" onClick={() => setStep(1)}>{t('wizardBack')}</Button>
                <Button variant="contained" onClick={() => setStep(3)} disabled={!dockName || !dockPath}>{t('wizardNext')}</Button>
              </Box>
            </>
          )}

          {step === 3 && (
            <>
              <Typography variant="h6">{t('wizardGetStarted')}</Typography>
              <Typography color="text.secondary" sx={{ mt: 1.5 }}>
                {dockName}: {dockPath}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, mt: 2, justifyContent: 'flex-end' }}>
                <Button variant="outlined" onClick={() => setStep(2)}>{t('wizardBack')}</Button>
                <Button variant="contained" onClick={handleFinish} disabled={creating}>
                  {creating ? t('creating') : t('wizardGetStarted')}
                </Button>
              </Box>
            </>
          )}
        </DialogContent>
      </Dialog>

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={setStoragePath}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
      {showDockFolderPicker && (
        <FolderPickerModal
          onSelect={setDockPath}
          onClose={() => setShowDockFolderPicker(false)}
        />
      )}
    </>
  );
}