import { useState } from 'react';
import { Dialog, DialogContent, Typography, Box, TextField, Button, Stepper, Step, StepLabel, LinearProgress, Alert, Fade, useTheme } from '@mui/material';
import type { StepIconProps } from '@mui/material/StepIcon';
import CheckIcon from '@mui/icons-material/Check';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';
import { FormField } from './shared';
import { generateNamingPreview } from '../utils/namingPreview';
import { usePathValidation } from '../hooks/usePathValidation';

function getPlatform(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform: string } };
  return nav.userAgentData?.platform || navigator.platform || '';
}

function isWindowsPlatform(): boolean {
  return getPlatform().toLowerCase().includes('win');
}

function getPathSeparator(): string {
  return isWindowsPlatform() ? '\\' : '/';
}

function getDefaultRepoPath(): string {
  return isWindowsPlatform() ? 'C:\\RepoMirror' : '~/RepoMirror';
}

function getDefaultDockPath(): string {
  const sep = getPathSeparator();
  return isWindowsPlatform() ? `C:\\RepoMirror${sep}default` : `~/RepoMirror${sep}default`;
}

function WizardStepIcon(props: StepIconProps) {
  const { active, completed, className, icon } = props;
  const theme = useTheme();
  const size = 24;

  if (completed) {
    return (
      <Box
        className={className}
        sx={{
          width: size,
          height: size,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.palette.success.main,
          color: theme.palette.success.contrastText,
        }}
      >
        <CheckIcon sx={{ fontSize: 16 }} />
      </Box>
    );
  }

  if (active) {
    return (
      <Box
        className={className}
        sx={{
          width: size,
          height: size,
          borderRadius: '50%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.palette.primary.main,
          color: theme.palette.primary.contrastText,
          fontSize: '0.75rem',
          fontWeight: 700,
        }}
      >
        {icon}
      </Box>
    );
  }

  return (
    <Box
      className={className}
      sx={{
        width: size,
        height: size,
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.palette.custom.surface3,
        color: theme.palette.custom.textTertiary,
        fontSize: '0.75rem',
        fontWeight: 500,
      }}
    >
      {icon}
    </Box>
  );
}

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { t } = useConfig();
  const [step, setStep] = useState(0);
  const [storagePath, setStoragePath] = useState(getDefaultRepoPath());
  const [dockName, setDockName] = useState('Default');
  const [dockPath, setDockPath] = useState(getDefaultDockPath());
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [showDockFolderPicker, setShowDockFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [dockNameError, setDockNameError] = useState('');
  const [skippedSteps, setSkippedSteps] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [namingStrategy, setNamingStrategy] = useState('{owner}/{repo}/{type}');

  const { status: pathStatus, validating: pathValidating } = usePathValidation(dockPath);

  const INVALID_NAME_CHARS = /[<>:"/\\|?*]/;

  const handleDockNameChange = (value: string) => {
    setDockName(value);
    if (INVALID_NAME_CHARS.test(value)) {
      setDockNameError(t('wizardInvalidName'));
    } else {
      setDockNameError('');
    }
  };

  const handleSkip = () => {
    setSkippedSteps(prev => new Set(prev).add(step));
    setStep(prev => prev + 1);
  };

  const handleFinish = async () => {
    setCreating(true);
    setError(null);
    setErrorDetails(null);
    try {
      if (!skippedSteps.has(2)) {
        await api.createDock(dockName, dockPath, namingStrategy);
      }
      await api.updateSettings({ wizard_completed: 'true' });
      onComplete();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(t('wizardErrorFailed'));
      setErrorDetails(msg);
    } finally {
      setCreating(false);
    }
  };

  const handleSkipSetup = async () => {
    setCreating(true);
    setError(null);
    setErrorDetails(null);
    try {
      await api.updateSettings({ wizard_completed: 'true' });
      onComplete();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(t('wizardErrorFailed'));
      setErrorDetails(msg);
    } finally {
      setCreating(false);
    }
  };

  const progress = (step / 3) * 100;

  return (
    <>
      <Dialog open={true} onClose={() => {}} disableEscapeKeyDown maxWidth="sm" fullWidth>
        <DialogContent sx={{ p: 3 }}>
          <Stepper activeStep={step} sx={{ mb: 2, '& .MuiStepLabel-label': { fontSize: '0.75rem' } }}>
            <Step><StepLabel StepIconComponent={WizardStepIcon}>{t('wizardStepWelcome')}</StepLabel></Step>
            <Step><StepLabel StepIconComponent={WizardStepIcon}>{t('wizardStepStorage')}</StepLabel></Step>
            <Step><StepLabel StepIconComponent={WizardStepIcon}>{t('wizardStepDock')}</StepLabel></Step>
            <Step><StepLabel StepIconComponent={WizardStepIcon}>{t('wizardStepDone')}</StepLabel></Step>
          </Stepper>
          <LinearProgress variant="determinate" value={progress} sx={{ mb: 3 }} />

          {step === 0 && (
            <Fade in={true} timeout={300}>
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>{t('wizardWelcome')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('wizardWelcomeHelp')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>{t('wizardWelcomeDesc')}</Typography>
                <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  <Button variant="text" onClick={handleSkip}>{t('wizardSkip')}</Button>
                  <Button variant="contained" onClick={() => setStep(1)}>{t('wizardNext')}</Button>
                </Box>
              </Box>
            </Fade>
          )}

          {step === 1 && (
            <Fade in={true} timeout={300}>
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>{t('wizardStoragePath')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('wizardStoragePathHelp')}</Typography>
                <Box sx={{ display: 'flex', gap: 1, mb: 2 }}>
                  <TextField size="small" value={storagePath} onChange={e => setStoragePath(e.target.value)} />
                  <Button variant="outlined" onClick={() => setShowFolderPicker(true)}>...</Button>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  <Button variant="text" onClick={handleSkip}>{t('wizardSkip')}</Button>
                  <Button variant="outlined" onClick={() => setStep(0)}>{t('wizardBack')}</Button>
                  <Button variant="contained" onClick={() => {
                    if (!dockPath || dockPath === getDefaultDockPath()) {
                      setDockPath(storagePath + getPathSeparator() + 'default');
                    }
                    setStep(2);
                  }} disabled={!storagePath.trim()}>{t('wizardNext')}</Button>
                </Box>
              </Box>
            </Fade>
          )}

          {step === 2 && (
            <Fade in={true} timeout={300}>
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>{t('wizardCreateDock')}</Typography>
                <Alert severity="info" sx={{ mb: 2 }}>{t('wizardDockIllustration')}</Alert>
                <Box sx={{ mb: 2 }}>
                  <FormField
                    label={t('wizardNamingStrategy')}
                    helpText={t('wizardNamingStrategyHelp')}
                  >
                    <TextField
                      size="small"
                      value={namingStrategy}
                      onChange={e => setNamingStrategy(e.target.value)}
                      placeholder="{owner}/{repo}/{type}"
                    />
                  </FormField>
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                    {t('wizardNamingPreview')}: <code>{generateNamingPreview(namingStrategy)}</code>
                  </Typography>
                </Box>
                <Box sx={{ mb: 2 }}>
                  <FormField
                    label={t('wizardDockName')}
                    error={dockNameError || undefined}
                    helpText={dockNameError ? undefined : t('wizardDockNameHelp')}
                  >
                    <TextField size="small" value={dockName} onChange={e => handleDockNameChange(e.target.value)} />
                  </FormField>
                </Box>
                <Box sx={{ mb: 2 }}>
                  <FormField
                    label={t('wizardDockPath')}
                    helpText={t('wizardDockPathHelp')}
                  >
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      <TextField size="small" value={dockPath} onChange={e => setDockPath(e.target.value)} />
                      <Button variant="outlined" onClick={() => setShowDockFolderPicker(true)}>...</Button>
                    </Box>
                  </FormField>
                  {pathValidating && (
                    <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
                      {t('wizardPathValidating')}
                    </Typography>
                  )}
                  {pathStatus === 'valid' && (
                    <Typography variant="caption" color="success.main" sx={{ mt: 0.5, display: 'block' }}>
                      {t('wizardPathValid')}
                    </Typography>
                  )}
                  {pathStatus === 'invalid' && (
                    <Typography variant="caption" color="error.main" sx={{ mt: 0.5, display: 'block' }}>
                      {t('wizardPathInvalid')}
                    </Typography>
                  )}
                  {pathStatus === 'drive_not_exist' && (
                    <Typography variant="caption" color="error.main" sx={{ mt: 0.5, display: 'block' }}>
                      {t('wizardPathDriveNotExist')}
                    </Typography>
                  )}
                  {pathStatus === 'non_empty' && (
                    <Typography variant="caption" color="warning.main" sx={{ mt: 0.5, display: 'block' }}>
                      {t('wizardPathNonEmpty')}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  <Button variant="text" onClick={handleSkip}>{t('wizardSkip')}</Button>
                  <Button variant="outlined" onClick={() => setStep(1)}>{t('wizardBack')}</Button>
                  <Button variant="contained" onClick={() => setStep(3)} disabled={!dockName || !dockPath || !!dockNameError || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating' || pathStatus === 'idle'}>{t('wizardNext')}</Button>
                </Box>
              </Box>
            </Fade>
          )}

          {step === 3 && (
            <Fade in={true} timeout={300}>
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>{t('wizardGetStarted')}</Typography>
                {skippedSteps.has(2) ? (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {t('wizardSkippedBanner')}
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {dockName}: {dockPath}
                  </Typography>
                )}
                {error && (
                  <Alert severity="error" sx={{ mb: 2 }} action={
                    <Button color="inherit" size="small" onClick={handleFinish} disabled={creating}>
                      {t('wizardErrorRetry')}
                    </Button>
                  }>
                    <Typography variant="subtitle2">{error}</Typography>
                    {errorDetails && (
                      <Typography variant="caption" component="div" sx={{ mt: 0.5, wordBreak: 'break-word' }}>
                        {errorDetails}
                      </Typography>
                    )}
                    <Typography variant="caption" component="div" sx={{ mt: 1 }}>
                      {t('wizardErrorHelp')}
                    </Typography>
                    <Box sx={{ mt: 1 }}>
                      <Button size="small" onClick={handleSkipSetup} disabled={creating}>
                        {t('wizardErrorSkip')}
                      </Button>
                    </Box>
                  </Alert>
                )}
                <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
                  <Button variant="outlined" onClick={() => setStep(2)}>{t('wizardBack')}</Button>
                  <Button variant="contained" onClick={handleFinish} disabled={creating}>
                    {creating ? t('creating') : t('wizardGetStarted')}
                  </Button>
                </Box>
              </Box>
            </Fade>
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
