import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent, DialogTitle, DialogActions, Typography, Box, TextField, Button, Stepper, Step, StepLabel, LinearProgress, Alert, Fade, IconButton, useTheme, Link, MenuItem, Select, InputLabel, FormControl, Card, CardContent, List, ListItem, ListItemButton, ListItemIcon, ListItemText, Collapse } from '@mui/material';
import type { StepIconProps } from '@mui/material/StepIcon';
import CheckIcon from '@mui/icons-material/Check';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'; // VI-14: outlined family
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import SyncAltOutlined from '@mui/icons-material/SyncAltOutlined';
import AssignmentOutlined from '@mui/icons-material/AssignmentOutlined';
import MenuBookOutlined from '@mui/icons-material/MenuBookOutlined';
import OpenInNewOutlined from '@mui/icons-material/OpenInNewOutlined';
import TerminalOutlined from '@mui/icons-material/TerminalOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import ExpandLessOutlined from '@mui/icons-material/ExpandLessOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';
import { FormField } from './shared';
import { systemDrive } from './shared/systemDrive';
import { usePathValidation } from '../hooks/usePathValidation';
import { isWindowsPlatform, getPathSeparator } from '../utils/platform';
import { logger } from '../utils/logger';

type ErrorCategory = 'network' | 'permission' | 'disk' | 'unknown';

const ERROR_CATEGORY_KEYS: Record<ErrorCategory, 'wizardErrorNetwork' | 'wizardErrorPermission' | 'wizardErrorDisk' | 'wizardErrorUnknown'> = {
  network: 'wizardErrorNetwork',
  permission: 'wizardErrorPermission',
  disk: 'wizardErrorDisk',
  unknown: 'wizardErrorUnknown',
};

function categorizeError(msg: string): ErrorCategory {
  const lower = msg.toLowerCase();
  if (lower.includes('network') || lower.includes('connect') || lower.includes('fetch') || lower.includes('timeout') || lower.includes('econnrefused') || lower.includes('enotfound') || lower.includes('dns')) {
    return 'network';
  }
  if (lower.includes('permission') || lower.includes('denied') || lower.includes('eacces') || lower.includes('unauthorized') || lower.includes('forbidden') || lower.includes('access')) {
    return 'permission';
  }
  if (lower.includes('disk') || lower.includes('space') || lower.includes('enospc') || lower.includes('full') || lower.includes('quota') || lower.includes('storage')) {
    return 'disk';
  }
  return 'unknown';
}

function getDefaultRepoPath(): string {
  return isWindowsPlatform() ? `${systemDrive()}\\RepoHarbor` : '~/RepoHarbor';
}

function getDefaultDockPath(): string {
  const sep = getPathSeparator();
  return isWindowsPlatform() ? `${systemDrive()}\\RepoHarbor${sep}default` : `~/RepoHarbor${sep}default`;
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

function WorkflowStep({ icon, label, desc }: { icon: React.ReactNode; label: string; desc: string }) {
  const theme = useTheme();
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', minWidth: 70 }}>
      <Box sx={{
        width: 40, height: 40, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
        backgroundColor: theme.palette.primary.main, color: theme.palette.primary.contrastText, mb: 0.5,
      }}>
        {icon}
      </Box>
      <Typography variant="caption" fontWeight={600}>{label}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.65rem', lineHeight: 1.2 }}>{desc}</Typography>
    </Box>
  );
}

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { t, lang, setLang } = useConfig();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [storagePath, setStoragePath] = useState(getDefaultRepoPath());
  const [dockName, setDockName] = useState(t('defaultDockName'));
  const [dockPath, setDockPath] = useState(getDefaultDockPath());
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [showDockFolderPicker, setShowDockFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [dockNameError, setDockNameError] = useState('');
  const [skippedSteps, setSkippedSteps] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [gitCheck, setGitCheck] = useState<{ available: boolean; version: string | null } | null>(null);
  const [namingStrategy] = useState('{owner}/{repo}/{type}');

  const { status: pathStatus, validating: pathValidating } = usePathValidation(dockPath);
  const { status: storageStatus, validating: storageValidating } = usePathValidation(storagePath);
  const pathRetriggerRef = useRef(false);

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

  const handleClose = () => {
    if (step < 3) {
      setShowCloseConfirm(true);
    } else {
      void handleCloseConfirmed();
    }
  };

  const handleCloseConfirmed = async () => {
    setShowCloseConfirm(false);
    try {
      await api.updateSettings({ wizard_completed: 'true' });
    } catch {
      // ignore
    }
    onComplete();
  };

  const handleFinish = async () => {
    setCreating(true);
    setError(null);
    setErrorDetails(null);
    setShowErrorDetails(false);
    try {
      if (!skippedSteps.has(2)) {
        await api.createDock(dockName, dockPath, namingStrategy);
      }
      await api.updateSettings({ wizard_completed: 'true' });
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('wizardSuccess'), type: 'success' },
      }));
      onComplete();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const category = categorizeError(msg);
      setError(t(ERROR_CATEGORY_KEYS[category]));
      setErrorDetails(msg);
      logger.warn('SetupWizard: handleFinish failed', { category, error: msg });
    } finally {
      setCreating(false);
    }
  };

  const handleSkipSetup = async () => {
    setCreating(true);
    setError(null);
    setErrorDetails(null);
    setShowErrorDetails(false);
    try {
      await api.updateSettings({ wizard_completed: 'true' });
      onComplete();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const category = categorizeError(msg);
      setError(t(ERROR_CATEGORY_KEYS[category]));
      setErrorDetails(msg);
      logger.warn('SetupWizard: handleSkipSetup failed', { category, error: msg });
    } finally {
      setCreating(false);
    }
  };

  const handleNavigateToRepos = async () => {
    try {
      await api.updateSettings({ wizard_completed: 'true' });
    } catch {
      // ignore
    }
    onComplete();
    navigate('/repositories');
  };

  useEffect(() => {
    if (step === 2 && pathStatus === 'idle' && !pathValidating && !pathRetriggerRef.current) {
      pathRetriggerRef.current = true;
      setDockPath(prev => {
        const sep = getPathSeparator();
        return prev.endsWith(sep) ? prev.slice(0, -1) : prev + sep;
      });
    }
  }, [step, pathStatus, pathValidating]);

  useEffect(() => {
    if (step === 0 && gitCheck === null) {
      api.gitCheck().then(setGitCheck).catch(() => setGitCheck({ available: false, version: null }));
    }
  }, [step, gitCheck]);

  const progress = (step / 3) * 100;

  const workflowSteps = [
    { icon: <FolderOutlined sx={{ fontSize: 20 }} />, label: t('wizardWorkflowDock'), desc: t('wizardWorkflowDockDesc') },
    { icon: <FolderOutlined sx={{ fontSize: 20 }} />, label: t('wizardWorkflowRepo'), desc: t('wizardWorkflowRepoDesc') },
    { icon: <SyncAltOutlined sx={{ fontSize: 20 }} />, label: t('wizardWorkflowSyncItem'), desc: t('wizardWorkflowSyncItemDesc') },
    { icon: <AssignmentOutlined sx={{ fontSize: 20 }} />, label: t('wizardWorkflowTask'), desc: t('wizardWorkflowTaskDesc') },
  ];

  return (
    <>
      <Dialog open={true} onClose={(_, reason) => { if (reason === 'backdropClick') return; handleClose(); }} disableEscapeKeyDown={false} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'flex-end', pb: 0, pt: 1, pr: 1 }}>
          <IconButton size="small" onClick={handleClose} aria-label={t('wizardClose')}>
            <CloseOutlinedIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ p: 3, pt: 1 }}>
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
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('wizardWelcomeDesc')}</Typography>
                {gitCheck?.available === false && (
                  <Alert severity="warning" sx={{ mb: 2 }}>
                    {t('wizardGitCheckWarning').split('{url}')[0]}
                    <Link href="https://git-scm.com/downloads" target="_blank" rel="noopener noreferrer">https://git-scm.com/downloads</Link>
                    {t('wizardGitCheckWarning').split('{url}')[1]}
                  </Alert>
                )}
                {gitCheck?.available === true && (
                  <Alert severity="success" sx={{ mb: 2 }}>
                    {t('wizardGitCheckSuccess').replace('{version}', gitCheck.version ?? '')}
                  </Alert>
                )}
                <FormControl size="small" fullWidth sx={{ mb: 2 }}>
                  <InputLabel>{t('wizardLanguageSelect')}</InputLabel>
                  <Select
                    value={lang}
                    label={t('wizardLanguageSelect')}
                    onChange={(e) => setLang(e.target.value as 'en' | 'zh' | 'auto')}
                  >
                    <MenuItem value="auto">{t('wizardLanguageAuto')}</MenuItem>
                    <MenuItem value="en">{t('wizardLanguageEn')}</MenuItem>
                    <MenuItem value="zh">{t('wizardLanguageZh')}</MenuItem>
                  </Select>
                </FormControl>
                <Box sx={{ mb: 3, p: 2, borderRadius: 1, backgroundColor: 'action.hover' }}>
                  <Typography variant="subtitle2" sx={{ mb: 1.5, textAlign: 'center' }}>{t('wizardWorkflowTitle')}</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, flexWrap: 'wrap', overflowX: 'auto' }}>
                    {workflowSteps.map((ws, idx) => (
                      <Box key={idx} sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                        <WorkflowStep icon={ws.icon} label={ws.label} desc={ws.desc} />
                        {idx < workflowSteps.length - 1 && <ArrowForwardIcon sx={{ fontSize: 16, color: 'text.secondary' }} />}
                      </Box>
                    ))}
                  </Box>
                </Box>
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
                  <Button variant="outlined" onClick={() => setShowFolderPicker(true)}>{t('browse')}</Button>
                </Box>
                {storageValidating && (
                  <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block', mb: 2 }}>
                    {t('wizardPathValidating')}
                  </Typography>
                )}
                {storageStatus === 'valid' && (
                  <Typography variant="caption" color="success.main" sx={{ mt: 0.5, display: 'block', mb: 2 }}>
                    {t('wizardPathValid')}
                  </Typography>
                )}
                {storageStatus === 'invalid' && (
                  <Typography variant="caption" color="error.main" sx={{ mt: 0.5, display: 'block', mb: 2 }}>
                    {t('wizardPathInvalid')}
                  </Typography>
                )}
                {storageStatus === 'drive_not_exist' && (
                  <Typography variant="caption" color="error.main" sx={{ mt: 0.5, display: 'block', mb: 2 }}>
                    {t('wizardPathDriveNotExist')}
                  </Typography>
                )}
                {storageStatus === 'non_empty' && (
                  <Typography variant="caption" color="warning.main" sx={{ mt: 0.5, display: 'block', mb: 2 }}>
                    {t('wizardPathNonEmpty')}
                  </Typography>
                )}
                <Box sx={{ mb: 2, p: 1.5, borderRadius: 1, backgroundColor: 'action.hover' }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>{t('wizardStoragePreview')}</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <FolderOutlined sx={{ fontSize: 16, color: 'primary.main' }} />
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>{storagePath || getDefaultRepoPath()}{getPathSeparator()}</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: '20px', mt: 0.5 }}>
                    <Box component="span" sx={{ color: 'text.secondary' }}>└──</Box>
                    <FolderOutlined sx={{ fontSize: 14, color: 'text.secondary' }} />
                    <Typography variant="body2" color="text.secondary">
                      {t('wizardStoragePreviewDock').replace('{name}', dockName || 'default')} → {(storagePath || getDefaultRepoPath()) + getPathSeparator() + (dockName || 'default').toLowerCase()}
                    </Typography>
                  </Box>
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
                      <Button variant="outlined" onClick={() => setShowDockFolderPicker(true)}>{t('browse')}</Button>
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
                  <Button variant="contained" onClick={() => setStep(3)} disabled={!dockName || !dockPath || !!dockNameError || pathStatus === 'invalid' || pathStatus === 'drive_not_exist' || pathStatus === 'validating'}>{t('wizardNext')}</Button>
                </Box>
              </Box>
            </Fade>
          )}

          {step === 3 && (
            <Fade in={true} timeout={300}>
              <Box>
                <Typography variant="h6" sx={{ mb: 1 }}>{t('wizardCompletionTitle')}</Typography>
                {skippedSteps.has(2) ? (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {t('wizardSkippedBanner')}
                  </Typography>
                ) : (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {dockName}: {dockPath}
                  </Typography>
                )}
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  {t('wizardCompletionDesc')}
                </Typography>
                <Card variant="outlined" sx={{ mb: 2 }}>
                  <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                    <List dense disablePadding>
                      <ListItem disableGutters>
                        <ListItemIcon sx={{ minWidth: 36 }}>
                          <MenuBookOutlined fontSize="small" color="primary" />
                        </ListItemIcon>
                        <ListItemText
                          primary={
                            <Link href="https://github.com/lh-hkust/RepoHarbor/blob/main/docs/getting-started.md" target="_blank" rel="noopener noreferrer" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                              {t('wizardQuickStart')}
                              <OpenInNewOutlined sx={{ fontSize: 14 }} />
                            </Link>
                          }
                        />
                      </ListItem>
                      <ListItem disableGutters>
                        <ListItemIcon sx={{ minWidth: 36 }}>
                          <FolderOutlined fontSize="small" color="primary" />
                        </ListItemIcon>
                        <ListItemButton disableGutters onClick={handleNavigateToRepos} sx={{ py: 0, px: 0 }}>
                          <ListItemText primary={t('wizardAddRepoGuide')} sx={{ color: 'primary.main', '&:hover': { textDecoration: 'underline' } }} />
                        </ListItemButton>
                      </ListItem>
                      {!skippedSteps.has(2) && (
                        <ListItem disableGutters>
                          <ListItemIcon sx={{ minWidth: 36 }}>
                            <TerminalOutlined fontSize="small" color="primary" />
                          </ListItemIcon>
                          <ListItemText
                            primary={t('wizardInstallPath')}
                            secondary={`${dockPath}`}
                            secondaryTypographyProps={{ sx: { fontSize: '0.75rem', wordBreak: 'break-all' } }}
                          />
                        </ListItem>
                      )}
                    </List>
                  </CardContent>
                </Card>
                {error && (
                  <Alert severity="error" sx={{ mb: 2 }} action={
                    <Button color="inherit" size="small" onClick={handleFinish} disabled={creating}>
                      {t('wizardErrorRetry')}
                    </Button>
                  }>
                    <Typography variant="subtitle2">{error}</Typography>
                    <Typography variant="caption" component="div" sx={{ mt: 1 }}>
                      {t('wizardErrorHelp')}
                    </Typography>
                    {errorDetails && (
                      <Box sx={{ mt: 1 }}>
                        <Button
                          size="small"
                          startIcon={showErrorDetails ? <ExpandLessOutlined /> : <ExpandMoreOutlined />}
                          onClick={() => setShowErrorDetails(!showErrorDetails)}
                        >
                          {t('wizardErrorViewDetails')}
                        </Button>
                        <Collapse in={showErrorDetails}>
                          <Typography variant="caption" component="div" sx={{ mt: 0.5, wordBreak: 'break-word', fontFamily: (theme) => theme.typography.fontMono.fontFamily, color: 'text.secondary' }}>
                            {errorDetails}
                          </Typography>
                        </Collapse>
                      </Box>
                    )}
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
      <Dialog open={showCloseConfirm} onClose={() => setShowCloseConfirm(false)}>
        <DialogTitle>{t('wizardCloseConfirm')}</DialogTitle>
        <DialogContent>
          <Typography>{t('wizardCloseConfirmDesc')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowCloseConfirm(false)}>{t('cancel')}</Button>
          <Button color="error" variant="contained" onClick={handleCloseConfirmed}>{t('close')}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}