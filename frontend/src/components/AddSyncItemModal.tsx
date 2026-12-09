import { useState, useEffect, useMemo } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import DialogContentText from '@mui/material/DialogContentText';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Collapse,
  FormControl,
  FormControlLabel,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Select,
  Step,
  StepLabel,
  Stepper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import FolderOpenOutlined from '@mui/icons-material/FolderOpenOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { ReleaseFilter, SyncItem, ClassifyResponse, ConfigPreviewResult, BranchInfo, RepositoryListItem, DockListItem, ItemPatch, Destination, NewDestination } from '../domain';
import { normalizeItemType } from '../domain';
import { FormField } from './shared/FormField';
import { FolderPickerModal } from './FolderPickerModal';
import { migrateOldFrequency, migrateOldPriority } from './BatchEditPropertiesModal';

const FREQUENCY_PRESETS: { value: string; labelKey: 'frequencyEveryHour' | 'frequencyEvery6Hours' | 'frequencyDaily' | 'frequencyWeekly' }[] = [
  { value: 'hourly', labelKey: 'frequencyEveryHour' },
  { value: '6h', labelKey: 'frequencyEvery6Hours' },
  { value: 'daily', labelKey: 'frequencyDaily' },
  { value: 'weekly', labelKey: 'frequencyWeekly' },
];

const CUSTOM_FREQUENCY_VALUE = '__custom__';

const PRIORITY_OPTIONS = [
  { value: 0, labelKey: 'priorityNormal' as const },
  { value: 1, labelKey: 'priorityHigh' as const },
  { value: 2, labelKey: 'priorityMedium' as const },
  { value: 3, labelKey: 'priorityLow' as const },
];

export function AddSyncItemModal({
  repoId,
  owner,
  repo,
  docks,
  defaultDockId,
  editItem,
  onClose,
  onToast,
  onCreated,
  onRepoChange,
  repositories,
}: {
  repoId?: string;
  owner: string;
  repo: string;
  docks: DockListItem[];
  defaultDockId?: string;
  editItem?: SyncItem;
  onClose: () => void;
  onToast: (t: { message: string; type: 'success' | 'error' | 'warning' }) => void;
  onCreated: () => Promise<void>;
  onRepoChange?: (repoId: string | null) => void;
  repositories?: RepositoryListItem[];
}) {
  const { t } = useConfig();
  const isEdit = !!editItem;
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(repoId || null);
  const [itemType, setItemType] = useState<'source' | 'release'>(normalizeItemType(editItem?.item_type) ?? 'source');
  const [branch, setBranch] = useState(editItem?.branch || 'main');
  const [dockId, setDockId] = useState(editItem?.dock_id || defaultDockId || '');
  const [subdirectory, setSubdirectory] = useState(editItem?.source_path || '');
  const [syncFrequencyMode, setSyncFrequencyMode] = useState<string>(CUSTOM_FREQUENCY_VALUE);
  const [customCron, setCustomCron] = useState('');
  const [customCronError, setCustomCronError] = useState(false);
  const [keepVersions, setKeepVersions] = useState(editItem?.release_filter?.keep_versions ?? 3);
  const [platforms, setPlatforms] = useState(editItem?.release_filter?.platforms.join(', ') || '');
  const [formats, setFormats] = useState(editItem?.release_filter?.formats.join(', ') || '');
  const [includePatterns, setIncludePatterns] = useState(editItem?.release_filter?.include_patterns.join('\n') || '');
  const [excludePatterns, setExcludePatterns] = useState(editItem?.release_filter?.exclude_patterns.join('\n') || '');
  const [checksumProtection, setChecksumProtection] = useState(editItem?.release_filter?.checksum_protection ?? false);
  const [architectures, setArchitectures] = useState(editItem?.release_filter?.architectures?.join(', ') || '');
  const [priority, setPriority] = useState(editItem?.priority != null ? migrateOldPriority(editItem.priority) : 0);
  const [syncTimeoutMinutes, setSyncTimeoutMinutes] = useState<string>(
    editItem?.sync_timeout_seconds ? String(Math.round(editItem.sync_timeout_seconds / 60)) : ''
  );
  const [proxy, setProxy] = useState(editItem?.proxy || '');
  const [sourceExcludePatterns, setSourceExcludePatterns] = useState<string[]>(editItem?.exclude_patterns || []);
  const [sourceExcludeInput, setSourceExcludeInput] = useState('');
  const [mirror, setMirror] = useState(editItem?.mirror ?? false);
  const [localPathOverride, setLocalPathOverride] = useState(editItem?.local_path_override || '');
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [classifyLoading, setClassifyLoading] = useState(false);
  const [classifyResult, setClassifyResult] = useState<ClassifyResponse | null>(null);
  const [classifyError, setClassifyError] = useState<string | null>(null);
  const [showClassifyResults, setShowClassifyResults] = useState(false);
  const [previewResult, setPreviewResult] = useState<ConfigPreviewResult | null>(null);
  const [previewPatch, setPreviewPatch] = useState<Partial<ItemPatch> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [branches, setBranches] = useState<string[]>([]);
  const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchError, setBranchError] = useState(false);
  const [branchErrorCategory, setBranchErrorCategory] = useState<string | null>(null);
  const [typeChangeDialog, setTypeChangeDialog] = useState<{ newType: 'source' | 'release'; oldType: 'source' | 'release' } | null>(null);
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
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const platformList = platforms.split(',').map(s => s.trim()).filter(Boolean);

  const toggleOs = (os: string, checked: boolean) => {
    const next = checked ? [...platformList, os] : platformList.filter(p => p !== os);
    setPlatforms(next.join(', '));
  };

  const archList = architectures.split(',').map(s => s.trim()).filter(Boolean);

  const toggleArch = (arch: string, checked: boolean) => {
    const next = checked ? [...archList, arch] : archList.filter(a => a !== arch);
    setArchitectures(next.join(', '));
  };

  const selectedDock = useMemo(() => docks.find(d => d.id === dockId), [docks, dockId]);

  useEffect(() => {
    if (!editItem && selectedDock?.default_proxy) {
      setProxy(selectedDock.default_proxy);
    }
  }, [selectedDock, editItem]);

  useEffect(() => {
    if (!dockId && (defaultDockId || docks.length > 0)) {
      setDockId(defaultDockId || docks[0].id);
    }
  }, [docks, defaultDockId, dockId]);

  useEffect(() => {
    const rawFreq = editItem?.sync_frequency || '';
    const migratedFreq = migrateOldFrequency(rawFreq) || rawFreq;
    const presetMatch = FREQUENCY_PRESETS.find(p => p.value === migratedFreq);
    if (presetMatch) {
      setSyncFrequencyMode(migratedFreq);
      setCustomCron('');
    } else {
      setSyncFrequencyMode(CUSTOM_FREQUENCY_VALUE);
      setCustomCron(migratedFreq);
      const validPattern = /^(hourly|daily(?::\d{1,2}:\d{2})?|weekly(?::\d:\d{1,2}:\d{2})?|([1-9]\d*[dhm])+)$/i;
      setCustomCronError(migratedFreq.trim() !== '' && !validPattern.test(migratedFreq.trim()));
    }
  }, [editItem?.sync_frequency]);

  useEffect(() => {
    if (!selectedRepoId) return;
    let cancelled = false;
    setBranchLoading(true);
    setBranchError(false);
    setBranchErrorCategory(null);
    api.listBranches(selectedRepoId)
      .then((result: BranchInfo) => {
        if (cancelled) return;
        setBranches(result.branches);
        setDefaultBranch(result.default_branch);
        setTruncated(result.truncated);
        setBranchError(result.error);
        if (result.error && result.error_category) {
          setBranchErrorCategory(result.error_category);
        }
        if (result.default_branch && !editItem?.branch) {
          setBranch(result.default_branch);
        } else if (result.branches.length > 0 && !editItem?.branch) {
          setBranch(result.branches[0]);
        }
      })
      .catch(() => { if (!cancelled) { setBranchError(true); setBranchErrorCategory('network'); } })
      .finally(() => { if (!cancelled) setBranchLoading(false); });
    return () => { cancelled = true; };
  }, [selectedRepoId, editItem?.branch]);

  useEffect(() => {
    const itemId = editItem?.id || createdItemId;
    if (!itemId) return;
    let cancelled = false;
    setDestLoading(true);
    api.listDestinations(itemId)
      .then(d => { if (!cancelled) setDestinations(d); })
      .catch(() => { if (!cancelled) setDestError(t('destinationFetchError')); })
      .finally(() => { if (!cancelled) setDestLoading(false); });
    return () => { cancelled = true; };
  }, [editItem?.id, createdItemId, t]);

  const handleRepoChange = (_: unknown, value: RepositoryListItem | null) => {
    const newRepoId = value?.id || null;
    setSelectedRepoId(newRepoId);
    if (onRepoChange) onRepoChange(newRepoId);
  };

  const handleItemTypeChange = (newType: 'source' | 'release') => {
    if (isEdit && newType !== itemType) {
      setTypeChangeDialog({ newType, oldType: itemType });
    } else {
      setItemType(newType);
      setActiveStep(0);
    }
  };

  const confirmTypeChange = () => {
    if (!typeChangeDialog) return;
    setItemType(typeChangeDialog.newType);
    setActiveStep(0);
    setSourceExcludePatterns([]);
    setMirror(false);
    setKeepVersions(3);
    setPlatforms('');
    setFormats('');
    setIncludePatterns('');
    setExcludePatterns('');
    setArchitectures('');
    setChecksumProtection(false);
    setTypeChangeDialog(null);
  };

  const handleSourceExcludeAdd = () => {
    const trimmed = sourceExcludeInput.trim();
    if (trimmed && !sourceExcludePatterns.includes(trimmed)) {
      setSourceExcludePatterns([...sourceExcludePatterns, trimmed]);
    }
    setSourceExcludeInput('');
  };

  const handleSourceExcludeDelete = (pattern: string) => {
    setSourceExcludePatterns(sourceExcludePatterns.filter(p => p !== pattern));
  };

  const getFrequencyValue = (): string => {
    if (syncFrequencyMode === CUSTOM_FREQUENCY_VALUE) {
      return customCron;
    }
    return syncFrequencyMode;
  };

  const buildPatch = (): Partial<ItemPatch> => {
    const patch: Partial<ItemPatch> = {};
    const freqValue = getFrequencyValue();

    if (itemType !== normalizeItemType(editItem?.item_type)) patch.item_type = itemType;
    if (itemType === 'source') {
      if (branch !== (editItem?.branch || '')) patch.branch = branch;
      if (subdirectory !== (editItem?.source_path || '')) patch.source_path = subdirectory;
    }
    const migratedEditFreq = editItem?.sync_frequency ? (migrateOldFrequency(editItem.sync_frequency) || editItem.sync_frequency) : '';
    if (freqValue !== migratedEditFreq) patch.sync_frequency = freqValue || null;
    if (priority !== (editItem?.priority != null ? migrateOldPriority(editItem.priority) : 0)) patch.priority = priority;
    if (proxy !== (editItem?.proxy || '')) patch.proxy = proxy.trim() || null;
    if (localPathOverride !== (editItem?.local_path_override || '')) patch.local_path_override = localPathOverride.trim() || null;
    if ((syncTimeoutMinutes ? parseInt(syncTimeoutMinutes, 10) * 60 : null) !== (editItem?.sync_timeout_seconds ?? null)) patch.sync_timeout_seconds = syncTimeoutMinutes ? parseInt(syncTimeoutMinutes, 10) * 60 : null;

    if (itemType === 'source') {
      if (mirror !== (editItem?.mirror ?? false)) patch.mirror = mirror;
      const currentExclude = editItem?.exclude_patterns || [];
      if (JSON.stringify(sourceExcludePatterns) !== JSON.stringify(currentExclude)) {
        patch.exclude_patterns = sourceExcludePatterns;
      }
    }

    if (itemType === 'release') {
      const filter: ReleaseFilter = {
        platforms: platforms.split(',').map(s => s.trim()).filter(Boolean),
        architectures: architectures.split(',').map(s => s.trim()).filter(Boolean),
        formats: formats.split(',').map(s => s.trim()).filter(Boolean),
        keep_versions: keepVersions,
        include_patterns: includePatterns.split('\n').map(s => s.trim()).filter(Boolean),
        exclude_patterns: excludePatterns.split('\n').map(s => s.trim()).filter(Boolean),
        checksum_protection: checksumProtection,
      };
      const originalFilter = editItem?.release_filter ?? null;
      if (JSON.stringify(filter) !== JSON.stringify(originalFilter)) {
        patch.release_filter = filter;
      }
    }
    return patch;
  };

  const handleSubmit = async () => {
    if (!dockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    if (!selectedRepoId) {
      onToast({ message: t('selectRepoForSyncItem'), type: 'error' });
      return;
    }
    if (syncFrequencyMode === CUSTOM_FREQUENCY_VALUE && !customCron.trim()) {
      setCustomCronError(true);
      return;
    }
    if (customCronError) return;
    if (submitting) return;
    setSubmitting(true);
    try {
      if (isEdit && editItem) {
        const patch = buildPatch();
        if (Object.keys(patch).length > 0) {
          const preview = await api.configPreviewSyncItem(editItem.id, patch);
          if (preview.has_impact) {
            setPreviewResult(preview);
            setPreviewPatch(patch);
            setSubmitting(false);
            return;
          }
          await api.updateSyncItem(editItem.id, patch as ItemPatch);
        }
      } else {
        const item = await api.createSyncItem(
          selectedRepoId,
          dockId,
          itemType,
          itemType === 'source' ? branch : undefined,
          subdirectory || undefined,
          itemType === 'release' && syncTimeoutMinutes
            ? parseInt(syncTimeoutMinutes, 10) * 60
            : undefined,
        );
        setCreatedItemId(item.id);
        onToast({ message: t('syncItemCreated'), type: 'success' });

        const patch: ItemPatch = {};
        const freqValue = getFrequencyValue();
        if (freqValue) patch.sync_frequency = freqValue;
        if (priority !== 0) patch.priority = priority;
        if (proxy) patch.proxy = proxy.trim();
        if (localPathOverride) patch.local_path_override = localPathOverride.trim();

        if (itemType === 'source') {
          if (mirror) patch.mirror = mirror;
          if (sourceExcludePatterns.length > 0) patch.exclude_patterns = sourceExcludePatterns;
        }

        if (itemType === 'release') {
          patch.release_filter = {
            platforms: platforms.split(',').map(s => s.trim()).filter(Boolean),
            architectures: architectures.split(',').map(s => s.trim()).filter(Boolean),
            formats: formats.split(',').map(s => s.trim()).filter(Boolean),
            keep_versions: keepVersions,
            include_patterns: includePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            exclude_patterns: excludePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            checksum_protection: checksumProtection,
          };
        }

        if (Object.keys(patch).length > 0) {
          try {
            await api.updateSyncItem(item.id, patch);
          } catch {
            onToast({ message: t('createSyncItemPartialWarning'), type: 'warning' });
            setSubmitting(false);
            await onCreated();
            return;
          }
        }
      }
      await onCreated();
      onToast({ message: t('settingsSaved'), type: 'success' });
      onClose();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewConfirm = async () => {
    if (!editItem || !previewPatch) return;
    setSubmitting(true);
    try {
      await api.updateSyncItem(editItem.id, previewPatch as ItemPatch);
      setPreviewResult(null);
      setPreviewPatch(null);
      await onCreated();
      onToast({ message: t('settingsSaved'), type: 'success' });
      onClose();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewCancel = () => {
    setPreviewResult(null);
    setPreviewPatch(null);
  };

  const applyClassifyResult = (result: ClassifyResponse) => {
    const detectedPlatforms = result.summary.platforms;
    const detectedArchitectures = result.summary.architectures;
    const detectedFormats = new Set<string>();
    for (const asset of result.assets) {
      const lowerName = asset.name.toLowerCase();
      if (lowerName.endsWith('.exe')) detectedFormats.add('exe');
      if (lowerName.endsWith('.msi')) detectedFormats.add('msi');
      if (lowerName.endsWith('.deb')) detectedFormats.add('deb');
      if (lowerName.endsWith('.rpm')) detectedFormats.add('rpm');
      if (lowerName.endsWith('.appimage')) detectedFormats.add('appimage');
      if (lowerName.endsWith('.dmg')) detectedFormats.add('dmg');
      if (lowerName.endsWith('.tar.gz')) detectedFormats.add('tar.gz');
      if (lowerName.endsWith('.zip')) detectedFormats.add('zip');
    }
    const osMapping: Record<string, string> = { windows: 'win', linux: 'linux', macos: 'macos' };
    const mappedPlatforms = detectedPlatforms.map(p => osMapping[p] || p).filter(Boolean);
    if (mappedPlatforms.length > 0) setPlatforms(mappedPlatforms.join(', '));
    if (detectedArchitectures.length > 0) setArchitectures(detectedArchitectures.join(', '));
    if (detectedFormats.size > 0) setFormats(Array.from(detectedFormats).join(', '));
  };

  const handleAutoDetect = async () => {
    setClassifyLoading(true);
    setClassifyError(null);
    setShowClassifyResults(true);
    try {
      const result = await api.classifyReleases(owner, repo);
      setClassifyResult(result);
      if (result.assets.length > 0) applyClassifyResult(result);
    } catch (e) {
      setClassifyError(e instanceof Error ? e.message : String(e));
    } finally {
      setClassifyLoading(false);
    }
  };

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
    const itemId = editItem?.id || createdItemId;
    if (!itemId) return;
    if (!destName.trim()) {
      setDestNameError(t('destinationNameRequired'));
      return;
    }
    if (!editingDest && destinations.some(d => d.destination_name === destName.trim())) {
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
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setDestSubmitting(false);
    }
  };

  const handleDestDelete = async () => {
    const itemId = editItem?.id || createdItemId;
    if (!itemId || !destDeleteTarget) return;
    setDestSubmitting(true);
    try {
      await api.deleteDestination(itemId, destDeleteTarget.id);
      const updated = await api.listDestinations(itemId);
      setDestinations(updated);
      setDestDeleteTarget(null);
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setDestSubmitting(false);
    }
  };

  const steps = itemType === 'release'
    ? [t('stepBasicInfo'), t('stepFilterConfig'), t('stepAdvancedSettings'), t('stepDestination')]
    : [t('stepBasicInfo'), t('stepFilterConfig'), t('stepAdvancedSettings')];

  const isStepValid = (step: number): boolean => {
    if (step === 0) return !!selectedRepoId && !!dockId;
    if (step === 2 && syncFrequencyMode === CUSTOM_FREQUENCY_VALUE) {
      return !customCronError && !!customCron.trim();
    }
    return true;
  };

  const handleNext = () => {
    if (!isStepValid(activeStep)) return;
    setActiveStep(prev => Math.min(prev + 1, steps.length - 1));
  };

  const handleBack = () => {
    setActiveStep(prev => Math.max(prev - 1, 0));
  };

  const repoOptions = repositories || [];
  const selectedRepoObj = repoOptions.find(r => r.id === selectedRepoId) || null;

  return (
    <>
      <Dialog open={true} onClose={() => setCancelConfirmOpen(true)} maxWidth="md" fullWidth>
        <DialogTitle>{isEdit ? t('editSyncItemTitle') : t('addSyncItemTitle')}</DialogTitle>
        <DialogContent>
          <Stepper activeStep={activeStep} sx={{ mb: 3 }}>
            {steps.map(label => (
              <Step key={label}>
                <StepLabel>{label}</StepLabel>
              </Step>
            ))}
          </Stepper>
          {activeStep === 0 && (
          <>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('repository')}>
              <Autocomplete
                options={repoOptions}
                getOptionLabel={(option: RepositoryListItem) => `${option.owner}/${option.repo}`}
                value={selectedRepoObj}
                onChange={handleRepoChange}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                disabled={isEdit}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder={t('selectRepoForSyncItem')}
                  />
                )}
              />
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('selectDock')} helpText={t('selectDockHint')}>
              <FormControl fullWidth>
                <Select value={dockId} onChange={e => setDockId(e.target.value)} disabled={isEdit}>
                  {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                </Select>
              </FormControl>
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('type')}>
              <FormControl fullWidth>
                <Select
                  value={itemType}
                  onChange={e => handleItemTypeChange(e.target.value as 'source' | 'release')}
                >
                  <MenuItem value="source">{t('source')}</MenuItem>
                  <MenuItem value="release">{t('releases')}</MenuItem>
                </Select>
              </FormControl>
            </FormField>
          </Box>

          {itemType === 'source' && (
            <Box sx={{ mb: 2 }}>
              <Autocomplete
                freeSolo
                autoSelect
                aria-label={t('branch')}
                options={branches}
                value={branch}
                onChange={(_, v) => setBranch(v || '')}
                loading={branchLoading}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label={t('branch')}
                    placeholder={defaultBranch || 'main'}
                    helperText={
                      branchError ? (
                        branchErrorCategory === 'auth' ? t('branchErrorAuth') :
                        branchErrorCategory === 'not_found' ? t('branchErrorNotFound') :
                        branchErrorCategory === 'rate_limit' ? t('branchErrorRateLimit') :
                        branchErrorCategory === 'network' ? t('branchErrorNetwork') :
                        t('branchErrorUnknown')
                      ) :
                      truncated ? t('branchListTruncated') : undefined
                    }
                  />
                )}
              />
            </Box>
          )}

          {itemType === 'source' && (
            <Box sx={{ mb: 2 }}>
              <FormField label={t('subdirectory')} helpText={t('subdirectoryHint')}>
                <TextField fullWidth placeholder="src/" value={subdirectory} onChange={e => setSubdirectory(e.target.value)} />
              </FormField>
            </Box>
          )}
          </>
          )}
          {activeStep === 1 && (
          <>
          {itemType === 'source' && (
            <Box sx={{ mb: 2 }}>
              <FormField label={t('excludePatterns')} helpText={t('sourceExcludePatternsHint')}>
                <TextField
                  fullWidth
                  placeholder="*.log, node_modules/"
                  value={sourceExcludeInput}
                  onChange={e => setSourceExcludeInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSourceExcludeAdd();
                    }
                  }}
                  slotProps={{
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <IconButton onClick={handleSourceExcludeAdd} edge="end" size="small">
                            <AddOutlined />
                          </IconButton>
                        </InputAdornment>
                      ),
                    },
                  }}
                />
                {sourceExcludePatterns.length > 0 && (
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                    {sourceExcludePatterns.map((pattern) => (
                      <Chip
                        key={pattern}
                        label={pattern}
                        size="small"
                        onDelete={() => handleSourceExcludeDelete(pattern)}
                      />
                    ))}
                  </Box>
                )}
              </FormField>
            </Box>
          )}

          {itemType === 'source' && (
            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={<Checkbox checked={mirror} onChange={e => setMirror(e.target.checked)} />}
                label={t('mirrorMode')}
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('mirrorModeHint')}</Typography>
            </Box>
          )}

          {itemType === 'release' && (
            <>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseKeepVersions')} helpText={t('releaseKeepVersionsHint')}>
                  <TextField fullWidth type="number" slotProps={{ htmlInput: { min: 0 } }} value={keepVersions} onChange={e => { const n = Number(e.target.value); setKeepVersions(Number.isFinite(n) ? n : 0); }} />
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Button variant="outlined" onClick={handleAutoDetect} disabled={classifyLoading} fullWidth>
                  {classifyLoading ? t('autoDetecting') : t('autoDetect')}
                </Button>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('autoDetectHint')}</Typography>
              </Box>
              {showClassifyResults && (
                <Box sx={{ mb: 2 }}>
                  <FormField label={t('autoDetectResults')}>
                    <Box sx={{ maxHeight: 200, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }}>
                    {classifyLoading && <Typography variant="body2">{t('autoDetecting')}</Typography>}
                    {classifyError && <Typography variant="body2" sx={{ color: 'error.main' }}>{t('autoDetectError')}: {classifyError}</Typography>}
                    {classifyResult && classifyResult.assets.length === 0 && <Typography variant="body2">{t('autoDetectNoResults')}</Typography>}
                    {classifyResult && classifyResult.assets.length > 0 && (
                      <TableContainer>
                        <Table size="small" sx={{ width: '100%' }}>
                          <TableHead>
                            <TableRow>
                              <TableCell>{t('tableFile')}</TableCell>
                              <TableCell align="center">{t('tableOs')}</TableCell>
                              <TableCell align="center">{t('tableArch')}</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {classifyResult.assets.map((asset) => (
                              <TableRow key={asset.name}>
                                <TableCell sx={{ wordBreak: 'break-all' }}>{asset.name}</TableCell>
                                <TableCell align="center">{asset.os ?? t('autoDetectUnidentified')}</TableCell>
                                <TableCell align="center">{asset.arch ?? t('autoDetectUnidentified')}</TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </Box>
                  </FormField>
                </Box>
              )}
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseOs')} helpText={t('releaseOsHint')}>
                  <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                    {(['win', 'linux', 'macos'] as const).map(os => (
                      <FormControlLabel
                        key={os}
                        control={<Checkbox checked={platformList.includes(os)} onChange={e => toggleOs(os, e.target.checked)} size="small" />}
                        label={os === 'win' ? t('osWindows') : os === 'linux' ? t('osLinux') : t('osMacos')}
                      />
                    ))}
                  </Box>
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseArchitecture')} helpText={t('releaseArchitectureHint')}>
                  <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                    {(['x64', 'arm64', 'x86'] as const).map(arch => (
                      <FormControlLabel
                        key={arch}
                        control={<Checkbox checked={archList.includes(arch)} onChange={e => toggleArch(arch, e.target.checked)} size="small" />}
                        label={arch === 'x64' ? t('archX64') : arch === 'arm64' ? t('archArm64') : t('archX86')}
                      />
                    ))}
                  </Box>
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseFormats')} helpText={t('releaseFormatsHint')}>
                  <TextField fullWidth placeholder="exe, msi, dmg, zip" value={formats} onChange={e => setFormats(e.target.value)} />
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseIncludePatterns')} helpText={t('releaseIncludePatternsHint')}>
                  <TextField fullWidth multiline rows={2} placeholder=".*windows.*" value={includePatterns} onChange={e => setIncludePatterns(e.target.value)} />
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseExcludePatterns')} helpText={t('releaseExcludePatternsHint')}>
                  <TextField fullWidth multiline rows={2} placeholder=".*-debug.*" value={excludePatterns} onChange={e => setExcludePatterns(e.target.value)} />
                </FormField>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormControlLabel
                  control={<Checkbox checked={checksumProtection} onChange={e => setChecksumProtection(e.target.checked)} />}
                  label={t('releaseChecksumProtection')}
                />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseChecksumProtectionHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormField label={t('releaseSyncTimeout')} helpText={t('releaseSyncTimeoutHint')}>
                  <TextField fullWidth type="number" slotProps={{ htmlInput: { min: 1 } }} placeholder="10" value={syncTimeoutMinutes} onChange={e => setSyncTimeoutMinutes(e.target.value)} />
                </FormField>
              </Box>
            </>
          )}
          </>
          )}
          {activeStep === 2 && (
          <>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('proxyField')} helpText={t('proxyFieldHint')}>
              <TextField
                fullWidth
                placeholder="http://127.0.0.1:7890"
                value={proxy}
                onChange={e => setProxy(e.target.value)}
              />
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('localPathOverride')} helpText={t('localPathOverrideHint')}>
              <TextField
                fullWidth
                placeholder=""
                value={localPathOverride}
                onChange={e => setLocalPathOverride(e.target.value)}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton onClick={() => setShowFolderPicker(true)} edge="end" size="small">
                          <FolderOpenOutlined />
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                }}
              />
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('syncFrequency')} helpText={t('syncFrequencyHint')}>
              <FormControl fullWidth>
                <Select
                  value={syncFrequencyMode}
                  onChange={e => {
                    const val = e.target.value;
                    setSyncFrequencyMode(val);
                  }}
                >
                  {FREQUENCY_PRESETS.map(p => (
                    <MenuItem key={p.value} value={p.value}>{t(p.labelKey)}</MenuItem>
                  ))}
                  <MenuItem value={CUSTOM_FREQUENCY_VALUE}>{t('frequencyCustom')}</MenuItem>
                </Select>
              </FormControl>
              {syncFrequencyMode === CUSTOM_FREQUENCY_VALUE && (
                <TextField
                  fullWidth
                  sx={{ mt: 1 }}
                  placeholder="hourly, daily, weekly, 1d, 12h, 30m"
                  value={customCron}
                  error={customCronError}
                  onChange={e => {
                    const val = e.target.value;
                    setCustomCron(val);
                    const validPattern = /^(hourly|daily(?::\d{1,2}:\d{2})?|weekly(?::\d:\d{1,2}:\d{2})?|([1-9]\d*[dhm])+)$/i;
                    setCustomCronError(val.trim() !== '' && !validPattern.test(val.trim()));
                  }}
                  helperText={customCronError ? t('syncFrequencyError') : t('syncFrequencyHint')}
                />
              )}
            </FormField>
          </Box>

          <Box sx={{ mb: 2 }}>
            <FormField label={t('priority')} helpText={t('priorityHint')}>
              <FormControl fullWidth>
                <Select value={priority} onChange={e => setPriority(Number(e.target.value))}>
                  {PRIORITY_OPTIONS.map(opt => (
                    <MenuItem key={opt.value} value={opt.value}>{t(opt.labelKey)}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </FormField>
          </Box>
          </>
          )}
          {((activeStep === 2 && itemType === 'source') || (activeStep === 3 && itemType === 'release')) && (
          <Box sx={{ mt: 2 }}>
            <Box
              sx={{ display: 'flex', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}
              onClick={() => setShowDestSection(!showDestSection)}
              role="button"
              tabIndex={0}
              aria-expanded={showDestSection}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setShowDestSection(!showDestSection); } }}
            >
              <Typography variant="subtitle2" sx={{ flex: 1 }}>
                {t('destinationAdditional')}
              </Typography>
              <IconButton size="small" disabled={!isEdit && !createdItemId} aria-label={showDestSection ? t('collapse') : t('expand')}>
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
                {!isEdit && !createdItemId ? (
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
                          const itemId = editItem?.id || createdItemId;
                          if (!itemId) return;
                          setDestError(null);
                          setDestLoading(true);
                          api.listDestinations(itemId)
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
                        <Button
                          size="small"
                          startIcon={<AddOutlined />}
                          onClick={() => {
                            setEditingDest(null);
                            resetDestForm();
                            setShowDestForm(true);
                          }}
                        >
                          {t('destinationAdd')}
                        </Button>
                      </Box>
                    ) : (
                      <>
                        {destinations.map(dest => {
                          const dock = docks.find(d => d.id === dest.root_id);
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
                                <Typography variant="body2">
                                  {dest.destination_name}
                                </Typography>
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
                          onClick={() => {
                            setEditingDest(null);
                            resetDestForm();
                            setShowDestForm(true);
                          }}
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
                          onChange={e => {
                            setDestName(e.target.value);
                            setDestNameError('');
                          }}
                          error={!!destNameError}
                          helperText={destNameError}
                          fullWidth
                          sx={{ mb: 2 }}
                        />
                        <FormControl fullWidth sx={{ mb: 2 }}>
                          <InputLabel>{t('destinationMode')}</InputLabel>
                          <Select
                            value={destMode}
                            onChange={e => setDestMode(e.target.value)}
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
                            onChange={e => setDestRootId(e.target.value)}
                            displayEmpty
                            label={t('destinationSelectDock')}
                          >
                            <MenuItem value="" disabled>
                              {t('destinationSelectDock')}
                            </MenuItem>
                            {docks.map(d => (
                              <MenuItem key={d.id} value={d.id}>
                                {d.name}
                              </MenuItem>
                            ))}
                          </Select>
                        </FormControl>
                        <TextField
                          label={t('destinationFolderGroup')}
                          value={destFolderGroup}
                          onChange={e => setDestFolderGroup(e.target.value)}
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
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelConfirmOpen(true)}>{t('cancel')}</Button>
          {activeStep > 0 && <Button onClick={handleBack}>{t('stepperBack')}</Button>}
          {activeStep < steps.length - 1 ? (
            <Button variant="contained" onClick={handleNext} disabled={!isStepValid(activeStep)}>
              {t('stepperNext')}
            </Button>
          ) : (
            <Button variant="contained" onClick={handleSubmit} disabled={!dockId || !selectedRepoId || submitting}>{isEdit ? t('save') : t('add')}</Button>
          )}
        </DialogActions>
      </Dialog>

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={(path) => {
            setLocalPathOverride(path);
            setShowFolderPicker(false);
          }}
          onClose={() => setShowFolderPicker(false)}
        />
      )}

      <Dialog open={!!typeChangeDialog} onClose={() => setTypeChangeDialog(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('changeTypeConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('changeTypeConfirmMessage')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTypeChangeDialog(null)}>{t('cancel')}</Button>
          <Button variant="contained" onClick={confirmTypeChange}>{t('confirm')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!previewResult} onClose={handlePreviewCancel} maxWidth="sm" fullWidth>
        <DialogTitle>{t('configPreviewTitle')}</DialogTitle>
        <DialogContent>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('configPreviewChangeType')}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {previewResult?.change_type === 'path_change' ? t('configPreviewPathChange')
                  : previewResult?.change_type === 'structure_change' ? t('configPreviewStructureChange')
                  : t('configPreviewNoImpact')}
              </Typography>
            </FormField>
          </Box>

          {previewResult && previewResult.dangerous_fields_changed.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <FormField label={t('configPreviewDangerousFields')}>
                <Box sx={{ p: 1, bgcolor: 'custom.surface2', borderRadius: 1 }}>
                  <Box component="ul" sx={{ m: 0, pl: 2 }}>
                    {previewResult.dangerous_fields_changed.map((f) => (
                      <Box component="li" key={f} sx={{ mb: 0.5 }}>
                        <Typography variant="body2">{f}</Typography>
                      </Box>
                    ))}
                  </Box>
                </Box>
              </FormField>
            </Box>
          )}

          {previewResult?.path_changed && (
            <Box sx={{ mb: 2 }}>
              <FormField label={t('configPreviewOldPath')}>
                <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>{previewResult.old_path || '—'}</Typography>
              </FormField>
              <Box sx={{ mt: 1 }}>
                <FormField label={t('configPreviewNewPath')}>
                  <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>{previewResult.new_path || '—'}</Typography>
                </FormField>
              </Box>
            </Box>
          )}

          {previewResult?.orphan_path && previewResult.orphan_path_exists && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {t('configPreviewOrphanWarning')}
              <Typography variant="body2" sx={{ mt: 0.5, wordBreak: 'break-all' }}>{previewResult.orphan_path}</Typography>
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handlePreviewCancel}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handlePreviewConfirm} disabled={submitting}>{t('configPreviewConfirm')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!destDeleteTarget} onClose={() => setDestDeleteTarget(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{t('destinationDeleteConfirm')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('destinationDeleteConfirmMessage')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDestDeleteTarget(null)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={handleDestDelete} disabled={destSubmitting}>
            {t('delete')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={cancelConfirmOpen} onClose={() => setCancelConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('stepperCancelConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('stepperCancelConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelConfirmOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={() => { setCancelConfirmOpen(false); onClose(); }}>
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
