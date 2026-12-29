import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import DialogContentText from '@mui/material/DialogContentText';
import { Alert, Box, Button, Step, StepLabel, Stepper, Typography } from '@mui/material';
import { useConfig } from '../../context/ConfigContext';
import { api } from '../../api';
import { toastError } from '../../utils/errorMapping';
import type {
  ReleaseFilter,
  SyncItem,
  ClassifyResponse,
  ConfigPreviewResult,
  BranchInfo,
  RepositoryListItem,
  DockListItem,
  ItemPatch,
} from '../../domain';
import { normalizeItemType } from '../../domain';
import { FormField } from '../shared/FormField';
import { migrateOldFrequency, migrateOldPriority } from '../BatchEditPropertiesModal';
import { BasicInfoStep } from './steps/BasicInfoStep';
import { SyncContentStep } from './steps/SyncContentStep';
import { ExecutionStep } from './steps/ExecutionStep';
import { StorageStep } from './steps/StorageStep';
import { resolvePrimaryPath } from './pathPreview';
import {
  FREQUENCY_PRESETS,
  CUSTOM_FREQUENCY_VALUE,
  MANUAL_FREQUENCY_VALUE,
  STEP_COUNT,
  STEP_STORAGE,
  isValidFrequency,
} from './constants';
import {
  type EditorMode,
  type SettingsWithEditorMode,
  type ValidationValues,
  resolveEditorMode,
  validateStep,
  isFormSubmittable,
  shouldExpandSourceAdvanced,
  shouldExpandReleaseAdvanced,
  shouldExpandExecutionAdvanced,
} from './validate';
import { SinglePageLayout } from './SinglePageLayout';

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
  const { t, settings } = useConfig() as { t: (k: string) => string; settings: SettingsWithEditorMode | null };
  const isEdit = !!editItem;
  // Defensive read: another batch is adding `sync_item_editor_mode` to the
  // Settings type. We narrow it locally so this module compiles regardless of
  // that change. undefined/null/'stepper' -> stepper; 'single-page' -> single.
  const editorMode: EditorMode = resolveEditorMode(settings);
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(repoId || null);
  const [itemType, setItemType] = useState<'source' | 'release'>(
    normalizeItemType(editItem?.item_type) ?? 'source',
  );
  const [branch, setBranch] = useState(editItem?.branch ?? '');
  const [dockId, setDockId] = useState(editItem?.dock_id || defaultDockId || '');
  const [subdirectory, setSubdirectory] = useState(editItem?.source_path || '');
  const [syncFrequencyMode, setSyncFrequencyMode] = useState<string>(CUSTOM_FREQUENCY_VALUE);
  const [customCron, setCustomCron] = useState('');
  const [customCronError, setCustomCronError] = useState(false);
  const [keepVersions, setKeepVersions] = useState(editItem?.release_filter?.keep_versions ?? 3);
  const [platforms, setPlatforms] = useState(editItem?.release_filter?.platforms.join(', ') || '');
  const [formats, setFormats] = useState(editItem?.release_filter?.formats.join(', ') || '');
  const [includePatterns, setIncludePatterns] = useState(
    editItem?.release_filter?.include_patterns.join('\n') || '',
  );
  const [excludePatterns, setExcludePatterns] = useState(
    editItem?.release_filter?.exclude_patterns.join('\n') || '',
  );
  const [checksumProtection, setChecksumProtection] = useState(
    editItem?.release_filter?.checksum_protection ?? false,
  );
  const [architectures, setArchitectures] = useState(
    editItem?.release_filter?.architectures?.join(', ') || '',
  );
  const [priority, setPriority] = useState(
    editItem?.priority != null ? migrateOldPriority(editItem.priority) : 0,
  );
  const [syncTimeoutMinutes, setSyncTimeoutMinutes] = useState<string>(
    editItem?.sync_timeout_seconds ? String(Math.round(editItem.sync_timeout_seconds / 60)) : '',
  );
  const [proxy, setProxy] = useState(editItem?.proxy || '');
  const [sourceExcludePatterns, setSourceExcludePatterns] = useState<string[]>(
    editItem?.exclude_patterns || [],
  );
  const [sourceExcludeInput, setSourceExcludeInput] = useState('');
  const [mirror, setMirror] = useState(editItem?.mirror ?? false);
  const [localPathOverride, setLocalPathOverride] = useState(editItem?.local_path_override || '');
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
  const [branchHasMore, setBranchHasMore] = useState(false);
  const [branchPage, setBranchPage] = useState(1);
  const [branchSearch, setBranchSearch] = useState('');
  const [typeSwitchDialog, setTypeSwitchDialog] = useState<'source' | 'release' | null>(null);
  const [createdItemId, setCreatedItemId] = useState<string | null>(null);
  const [createdBaseline, setCreatedBaseline] = useState<SyncItem | null>(null);
  const [activeStep, setActiveStep] = useState(0);
  const [maxVisitedStep, setMaxVisitedStep] = useState(0);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const freqTouchedRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  /** Identity fields (repo/dock/type) are immutable after creation. */
  const identityLocked = isEdit || !!createdItemId;

  const selectedDock = useMemo(() => docks.find((d) => d.id === dockId), [docks, dockId]);
  const repoOptions = repositories || [];
  const selectedRepoObj = repoOptions.find((r) => r.id === selectedRepoId) || null;

  const markDirty = () => setIsDirty(true);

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

  // Initialize the frequency control from the item being edited. An empty
  // frequency means the item is manual-only, so the manual option is selected.
  const editSyncFrequency = editItem?.sync_frequency ?? null;
  useEffect(() => {
    if (!isEdit) return;
    const rawFreq = editSyncFrequency || '';
    const migratedFreq = migrateOldFrequency(rawFreq) || rawFreq;
    const presetMatch = FREQUENCY_PRESETS.find((p) => p.value === migratedFreq);
    if (presetMatch) {
      setSyncFrequencyMode(migratedFreq);
      setCustomCron('');
      setCustomCronError(false);
    } else if (migratedFreq) {
      setSyncFrequencyMode(CUSTOM_FREQUENCY_VALUE);
      setCustomCron(migratedFreq);
      setCustomCronError(!isValidFrequency(migratedFreq));
    } else {
      setSyncFrequencyMode(MANUAL_FREQUENCY_VALUE);
      setCustomCron('');
      setCustomCronError(false);
    }
  }, [isEdit, editSyncFrequency]);

  // Create mode: prefill the frequency selection from the selected dock's
  // default_sync_frequency until the user picks one themselves. A dock
  // without a default leaves the manual option selected.
  useEffect(() => {
    if (editItem || createdItemId || freqTouchedRef.current) return;
    if (!selectedDock) return;
    const raw = selectedDock.default_sync_frequency || '';
    const migrated = migrateOldFrequency(raw) || raw;
    const presetMatch = FREQUENCY_PRESETS.find((p) => p.value === migrated);
    if (presetMatch) {
      setSyncFrequencyMode(migrated);
      setCustomCron('');
      setCustomCronError(false);
    } else if (migrated) {
      setSyncFrequencyMode(CUSTOM_FREQUENCY_VALUE);
      setCustomCron(migrated);
      setCustomCronError(!isValidFrequency(migrated));
    } else {
      setSyncFrequencyMode(MANUAL_FREQUENCY_VALUE);
      setCustomCron('');
      setCustomCronError(false);
    }
  }, [selectedDock, editItem, createdItemId]);

  // Load branches for the selected repository. A change of repo or search
  // keyword resets to page 1; loading more appends to the existing list.
  const branchSearchRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadBranchesPage = useCallback(
    async (
      repoId: string,
      page: number,
      search: string,
      append: boolean,
    ) => {
      if (!append) setBranchLoading(true);
      setBranchError(false);
      setBranchErrorCategory(null);
      try {
        const result: BranchInfo = await api.listBranches(repoId, {
          page,
          search: search || undefined,
        });
        if (append) {
          setBranches((prev) => {
            const seen = new Set(prev);
            return [...prev, ...result.branches.filter((b) => !seen.has(b))];
          });
        } else {
          setBranches(result.branches);
        }
        setDefaultBranch(result.default_branch);
        setTruncated(result.truncated);
        setBranchHasMore(result.has_more);
        setBranchPage(page);
        setBranchError(result.error);
        if (result.error && result.error_category) {
          setBranchErrorCategory(result.error_category);
        }
        if (result.default_branch && !editItem?.branch && !append) {
          setBranch(result.default_branch);
        } else if (result.branches.length > 0 && !editItem?.branch && !append) {
          setBranch(result.branches[0]);
        }
      } catch {
        setBranchError(true);
        setBranchErrorCategory('network');
      } finally {
        if (!append) setBranchLoading(false);
      }
    },
    [editItem?.branch],
  );

  useEffect(() => {
    if (!selectedRepoId) return;
    let cancelled = false;
    // Debounce search so typing doesn't fire a request per keystroke.
    if (branchSearchRef.current) clearTimeout(branchSearchRef.current);
    branchSearchRef.current = setTimeout(() => {
      if (cancelled) return;
      void loadBranchesPage(selectedRepoId, 1, branchSearch, false);
    }, 300);
    return () => {
      cancelled = true;
      if (branchSearchRef.current) clearTimeout(branchSearchRef.current);
    };
  }, [selectedRepoId, branchSearch, loadBranchesPage]);

  const handleLoadMoreBranches = useCallback(() => {
    if (!selectedRepoId || branchLoading || !branchHasMore) return;
    void loadBranchesPage(selectedRepoId, branchPage + 1, branchSearch, true);
  }, [selectedRepoId, branchLoading, branchHasMore, branchPage, branchSearch, loadBranchesPage]);

  const handleBranchSearchChange = useCallback((value: string) => {
    setBranchSearch(value);
  }, []);

  useEffect(() => {
    setMaxVisitedStep((prev) => Math.max(prev, activeStep));
  }, [activeStep]);

  const handleRepoChange = (newRepoId: string | null) => {
    setSelectedRepoId(newRepoId);
    markDirty();
    if (onRepoChange) onRepoChange(newRepoId);
  };

  // Type is selectable only while creating. Switching asks for confirmation
  // because type-specific fields are honestly cleared (see confirmTypeSwitch).
  const handleItemTypeChange = (newType: 'source' | 'release') => {
    if (identityLocked || newType === itemType) return;
    setTypeSwitchDialog(newType);
  };

  const confirmTypeSwitch = () => {
    if (!typeSwitchDialog) return;
    setItemType(typeSwitchDialog);
    setBranch(defaultBranch ?? '');
    setSubdirectory('');
    setSourceExcludePatterns([]);
    setSourceExcludeInput('');
    setMirror(false);
    setKeepVersions(3);
    setPlatforms('');
    setFormats('');
    setIncludePatterns('');
    setExcludePatterns('');
    setArchitectures('');
    setChecksumProtection(false);
    setTypeSwitchDialog(null);
    markDirty();
  };

  const handleSourceExcludeAdd = () => {
    const trimmed = sourceExcludeInput.trim();
    if (trimmed && !sourceExcludePatterns.includes(trimmed)) {
      setSourceExcludePatterns([...sourceExcludePatterns, trimmed]);
    }
    setSourceExcludeInput('');
    markDirty();
  };

  const handleSourceExcludeDelete = (pattern: string) => {
    setSourceExcludePatterns(sourceExcludePatterns.filter((p) => p !== pattern));
    markDirty();
  };

  const markFrequencyTouched = () => {
    freqTouchedRef.current = true;
    markDirty();
  };

  const getFrequencyValue = (): string | null => {
    if (syncFrequencyMode === MANUAL_FREQUENCY_VALUE) return null;
    if (syncFrequencyMode === CUSTOM_FREQUENCY_VALUE) return customCron;
    return syncFrequencyMode;
  };

  const handleCustomCronChange = (val: string) => {
    setCustomCron(val);
    setCustomCronError(val.trim() !== '' && !isValidFrequency(val));
    markFrequencyTouched();
  };

  const steps = [
    t('stepBasicInfo'),
    t('stepSyncContent'),
    t('stepExecution'),
    t('stepStorageTarget'),
  ];

  // Validation is shared with the single-page layout via validate.ts so the
  // two modes can never drift apart.
  const validationValues: ValidationValues = {
    selectedRepoId,
    dockId,
    itemType,
    branch,
    syncFrequencyMode,
    customCron,
    customCronError,
  };

  const isStepValid = (step: number): boolean => validateStep(step, validationValues);

  const handleNext = () => {
    if (!isStepValid(activeStep)) return;
    setActiveStep((prev) => Math.min(prev + 1, STEP_COUNT - 1));
  };

  const handleBack = () => {
    setActiveStep((prev) => Math.max(prev - 1, 0));
  };

  // Completed/validated steps are directly reachable via the stepper labels
  // (US-10). In edit mode any step is reachable; in create mode a forward
  // jump requires every earlier step to be valid.
  const isStepClickable = (target: number): boolean => {
    if (target === activeStep) return false;
    if (identityLocked) return true;
    if (target < activeStep) return true;
    if (target > maxVisitedStep) return false;
    for (let i = 0; i < target; i++) {
      if (!isStepValid(i)) return false;
    }
    return true;
  };

  const handleStepClick = (target: number) => {
    if (isStepClickable(target)) setActiveStep(target);
  };

  const buildReleaseFilter = (): ReleaseFilter => ({
    platforms: platforms
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    architectures: architectures
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    formats: formats
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    keep_versions: keepVersions,
    include_patterns: includePatterns
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    exclude_patterns: excludePatterns
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
    checksum_protection: checksumProtection,
  });

  const buildPatch = (): Partial<ItemPatch> => {
    const patch: Partial<ItemPatch> = {};
    const baseline = editItem ?? createdBaseline;
    const freqValue = getFrequencyValue();

    // item_type is intentionally never patched: the backend PATCH contract
    // does not support changing it, and the UI locks it after creation.
    if (itemType === 'source') {
      if (branch !== (baseline?.branch || '')) patch.branch = branch;
      if (subdirectory !== (baseline?.source_path || '')) patch.source_path = subdirectory;
    }
    const baselineFreqRaw = baseline?.sync_frequency || '';
    const baselineFreq = baselineFreqRaw
      ? migrateOldFrequency(baselineFreqRaw) || baselineFreqRaw
      : null;
    if (freqValue !== baselineFreq) patch.sync_frequency = freqValue;
    if (priority !== (baseline?.priority != null ? migrateOldPriority(baseline.priority) : 0))
      patch.priority = priority;
    if (proxy !== (baseline?.proxy || '')) patch.proxy = proxy.trim() || null;
    if (localPathOverride !== (baseline?.local_path_override || ''))
      patch.local_path_override = localPathOverride.trim() || null;
    if (
      (syncTimeoutMinutes ? parseInt(syncTimeoutMinutes, 10) * 60 : null) !==
      (baseline?.sync_timeout_seconds ?? null)
    )
      patch.sync_timeout_seconds = syncTimeoutMinutes
        ? parseInt(syncTimeoutMinutes, 10) * 60
        : null;

    if (itemType === 'source') {
      if (mirror !== (baseline?.mirror ?? false)) patch.mirror = mirror;
      const currentExclude = baseline?.exclude_patterns || [];
      if (JSON.stringify(sourceExcludePatterns) !== JSON.stringify(currentExclude)) {
        patch.exclude_patterns = sourceExcludePatterns;
      }
    }

    if (itemType === 'release') {
      const filter = buildReleaseFilter();
      const originalFilter = baseline?.release_filter ?? null;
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
      if (editItem || createdItemId) {
        const itemId = editItem?.id || createdItemId!;
        const patch = buildPatch();
        if (Object.keys(patch).length > 0) {
          const preview = await api.configPreviewSyncItem(itemId, patch);
          if (preview.has_impact) {
            setPreviewResult(preview);
            setPreviewPatch(patch);
            setSubmitting(false);
            return;
          }
          await api.updateSyncItem(itemId, patch as ItemPatch);
        }
        await onCreated();
        onToast({ message: t('settingsSaved'), type: 'success' });
        onClose();
      } else {
        const timeoutSeconds = syncTimeoutMinutes
          ? parseInt(syncTimeoutMinutes, 10) * 60
          : undefined;
        const item = await api.createSyncItem(
          selectedRepoId,
          dockId,
          itemType,
          itemType === 'source' ? branch : undefined,
          subdirectory || undefined,
          timeoutSeconds,
        );
        setCreatedItemId(item.id);
        onToast({ message: t('syncItemCreated'), type: 'success' });

        const patch: ItemPatch = {};
        // Manual submits an explicit null, matching auto-created items.
        patch.sync_frequency = getFrequencyValue();
        if (priority !== 0) patch.priority = priority;
        if (proxy) patch.proxy = proxy.trim();
        if (localPathOverride) patch.local_path_override = localPathOverride.trim();
        if (itemType === 'source') {
          if (mirror) patch.mirror = mirror;
          if (sourceExcludePatterns.length > 0) patch.exclude_patterns = sourceExcludePatterns;
        }
        if (itemType === 'release') {
          patch.release_filter = buildReleaseFilter();
        }

        let patchApplied = true;
        try {
          await api.updateSyncItem(item.id, patch);
        } catch {
          patchApplied = false;
          onToast({ message: t('createSyncItemPartialWarning'), type: 'warning' });
        }

        setCreatedBaseline({
          id: item.id,
          repo_id: selectedRepoId,
          dock_id: dockId,
          item_type: itemType,
          branch: itemType === 'source' ? branch : '',
          source_path: subdirectory,
          mirror: patchApplied && itemType === 'source' ? mirror : false,
          proxy: patchApplied && proxy ? proxy.trim() : null,
          exclude_patterns: patchApplied && itemType === 'source' ? sourceExcludePatterns : [],
          release_filter: patchApplied && itemType === 'release' ? buildReleaseFilter() : null,
          local_path_override: patchApplied && localPathOverride ? localPathOverride.trim() : null,
          sync_frequency: patchApplied ? getFrequencyValue() : null,
          sync_timeout_seconds: timeoutSeconds ?? null,
          last_status: null,
          last_synced_at: null,
          last_commit: null,
          current_state: 'idle',
          dirty: false,
          storage_size: 0,
          paused: false,
          priority: patchApplied ? priority : 0,
          created_at: '',
          updated_at: '',
        });

        // Keep the wizard open so destinations can be configured right away
        // (US-09) instead of closing on success. In stepper mode the wizard
        // jumps to the storage step; in single-page mode the storage region is
        // already visible below, so we just clear the dirty flag and hint the
        // user to scroll down.
        if (editorMode === 'stepper') {
          setActiveStep(STEP_STORAGE);
        } else {
          onToast({ message: t('singlePageCreatedScrollHint'), type: 'success' });
        }
        setIsDirty(false);
        await onCreated();
      }
    } catch (e) {
      onToast(toastError(t, e, 'syncFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewConfirm = async () => {
    if (!editItem && !createdItemId) return;
    if (!previewPatch) return;
    setSubmitting(true);
    try {
      const itemId = editItem?.id || createdItemId!;
      await api.updateSyncItem(itemId, previewPatch as ItemPatch);
      setPreviewResult(null);
      setPreviewPatch(null);
      await onCreated();
      onToast({ message: t('settingsSaved'), type: 'success' });
      onClose();
    } catch (e) {
      onToast(toastError(t, e, 'syncFailed'));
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
    const mappedPlatforms = detectedPlatforms.map((p) => osMapping[p] || p).filter(Boolean);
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
      markDirty();
    } catch (e) {
      setClassifyError(e instanceof Error ? e.message : String(e));
    } finally {
      setClassifyLoading(false);
    }
  };

  // Enter in a single-line input advances the wizard (US-11). preventDefault
  // suppresses the native implicit form submission so only one path runs.
  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target as HTMLElement;
    // Ignore Enter originating from portal content (dialogs rendered inside
    // the form's React tree, e.g. the folder picker): React synthetic events
    // bubble through the React tree even though the DOM node is portaled out.
    if (formRef.current && !formRef.current.contains(target)) return;
    if (target.tagName !== 'INPUT') return;
    const role = target.getAttribute('role');
    if (role === 'combobox' && target.getAttribute('aria-expanded') !== 'false') return;
    e.preventDefault();
    if (submitting) return;
    // Single-page mode has no steps: Enter always submits.
    if (editorMode === 'stepper' && activeStep < STEP_COUNT - 1) {
      handleNext();
      return;
    }
    void handleSubmit();
  };

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    if (editorMode === 'stepper' && activeStep < STEP_COUNT - 1) {
      handleNext();
      return;
    }
    void handleSubmit();
  };

  // Esc/backdrop/cancel only confirm when the form is dirty (US-12).
  const handleRequestClose = () => {
    if (isDirty) {
      setCancelConfirmOpen(true);
    } else {
      onClose();
    }
  };

  const primaryPath = useMemo(
    () =>
      resolvePrimaryPath({
        dock: selectedDock,
        repo: selectedRepoObj,
        itemType,
        branch,
        localPathOverride,
      }),
    [selectedDock, selectedRepoObj, itemType, branch, localPathOverride],
  );

  return (
    <>
      <Dialog open={true} onClose={handleRequestClose} maxWidth="md" fullWidth>
        <DialogTitle>{isEdit ? t('editSyncItemTitle') : t('addSyncItemTitle')}</DialogTitle>
        <DialogContent>
          <form
            id="sync-item-form"
            ref={formRef}
            noValidate
            onSubmit={handleFormSubmit}
            onKeyDown={handleFormKeyDown}
          >
            {editorMode === 'single-page' ? (
              <SinglePageLayout
                identity={{
                  repoOptions,
                  selectedRepoId,
                  onSelectRepo: handleRepoChange,
                  identityLocked,
                  itemType,
                  onRequestItemTypeChange: handleItemTypeChange,
                  docks,
                  dockId,
                  onSelectDock: (v) => {
                    setDockId(v);
                    markDirty();
                  },
                  primaryPath,
                }}
                content={{
                  itemType,
                  branch,
                  onBranchChange: (v) => {
                    setBranch(v);
                    markDirty();
                  },
                  branches,
                  branchLoading,
                  defaultBranch,
                  branchError,
                  branchErrorCategory,
                  truncated,
                  hasMore: branchHasMore,
                  onLoadMore: handleLoadMoreBranches,
                  onSearchChange: handleBranchSearchChange,
                  subdirectory,
                  onSubdirectoryChange: (v) => {
                    setSubdirectory(v);
                    markDirty();
                  },
                  sourceExcludeInput,
                  onSourceExcludeInputChange: (v) => {
                    setSourceExcludeInput(v);
                    markDirty();
                  },
                  onSourceExcludeAdd: handleSourceExcludeAdd,
                  onSourceExcludeDelete: handleSourceExcludeDelete,
                  sourceExcludePatterns,
                  mirror,
                  onMirrorChange: (v) => {
                    setMirror(v);
                    markDirty();
                  },
                  keepVersions,
                  onKeepVersionsChange: (v) => {
                    setKeepVersions(v);
                    markDirty();
                  },
                  platforms,
                  onPlatformsChange: (v) => {
                    setPlatforms(v);
                    markDirty();
                  },
                  architectures,
                  onArchitecturesChange: (v) => {
                    setArchitectures(v);
                    markDirty();
                  },
                  formats,
                  onFormatsChange: (v) => {
                    setFormats(v);
                    markDirty();
                  },
                  includePatterns,
                  onIncludePatternsChange: (v) => {
                    setIncludePatterns(v);
                    markDirty();
                  },
                  excludePatterns,
                  onExcludePatternsChange: (v) => {
                    setExcludePatterns(v);
                    markDirty();
                  },
                  checksumProtection,
                  onChecksumProtectionChange: (v) => {
                    setChecksumProtection(v);
                    markDirty();
                  },
                  classifyLoading,
                  classifyResult,
                  classifyError,
                  showClassifyResults,
                  onAutoDetect: handleAutoDetect,
                }}
                execution={{
                  syncFrequencyMode,
                  onFrequencyModeChange: (v) => {
                    setSyncFrequencyMode(v);
                    markFrequencyTouched();
                  },
                  customCron,
                  onCustomCronChange: handleCustomCronChange,
                  customCronError,
                  priority,
                  onPriorityChange: (v) => {
                    setPriority(v);
                    markDirty();
                  },
                  proxy,
                  onProxyChange: (v) => {
                    setProxy(v);
                    markDirty();
                  },
                  syncTimeoutMinutes,
                  onSyncTimeoutChange: (v) => {
                    setSyncTimeoutMinutes(v);
                    markDirty();
                  },
                }}
                storage={{
                  itemId: editItem?.id ?? createdItemId,
                  justCreated: !isEdit && !!createdItemId,
                  onFinish: handleRequestClose,
                  onToast,
                  primaryPath,
                  localPathOverride,
                  onLocalPathOverrideChange: (v) => {
                    setLocalPathOverride(v);
                    markDirty();
                  },
                }}
              />
            ) : (
              <>
                <Stepper activeStep={activeStep} sx={{ mb: 3 }}>
                  {steps.map((label, idx) => (
                    <Step key={label} completed={idx < activeStep}>
                      <StepLabel
                        onClick={() => handleStepClick(idx)}
                        sx={isStepClickable(idx) ? { cursor: 'pointer' } : undefined}
                      >
                        {label}
                      </StepLabel>
                    </Step>
                  ))}
                </Stepper>
                {activeStep === 0 && (
                  <BasicInfoStep
                    repoOptions={repoOptions}
                    selectedRepoId={selectedRepoId}
                    onSelectRepo={handleRepoChange}
                    identityLocked={identityLocked}
                    itemType={itemType}
                    onRequestItemTypeChange={handleItemTypeChange}
                    docks={docks}
                    dockId={dockId}
                    onSelectDock={(v) => {
                      setDockId(v);
                      markDirty();
                    }}
                    primaryPath={primaryPath}
                  />
                )}
                {activeStep === 1 && (
                  <SyncContentStep
                    itemType={itemType}
                    branch={branch}
                    onBranchChange={(v) => {
                      setBranch(v);
                      markDirty();
                    }}
                    branches={branches}
                    branchLoading={branchLoading}
                    defaultBranch={defaultBranch}
                    branchError={branchError}
                    branchErrorCategory={branchErrorCategory}
                    truncated={truncated}
                    hasMore={branchHasMore}
                    onLoadMore={handleLoadMoreBranches}
                    onSearchChange={handleBranchSearchChange}
                    subdirectory={subdirectory}
                    onSubdirectoryChange={(v) => {
                      setSubdirectory(v);
                      markDirty();
                    }}
                    sourceExcludeInput={sourceExcludeInput}
                    onSourceExcludeInputChange={(v) => {
                      setSourceExcludeInput(v);
                      markDirty();
                    }}
                    onSourceExcludeAdd={handleSourceExcludeAdd}
                    onSourceExcludeDelete={handleSourceExcludeDelete}
                    sourceExcludePatterns={sourceExcludePatterns}
                    mirror={mirror}
                    onMirrorChange={(v) => {
                      setMirror(v);
                      markDirty();
                    }}
                    keepVersions={keepVersions}
                    onKeepVersionsChange={(v) => {
                      setKeepVersions(v);
                      markDirty();
                    }}
                    platforms={platforms}
                    onPlatformsChange={(v) => {
                      setPlatforms(v);
                      markDirty();
                    }}
                    architectures={architectures}
                    onArchitecturesChange={(v) => {
                      setArchitectures(v);
                      markDirty();
                    }}
                    formats={formats}
                    onFormatsChange={(v) => {
                      setFormats(v);
                      markDirty();
                    }}
                    includePatterns={includePatterns}
                    onIncludePatternsChange={(v) => {
                      setIncludePatterns(v);
                      markDirty();
                    }}
                    excludePatterns={excludePatterns}
                    onExcludePatternsChange={(v) => {
                      setExcludePatterns(v);
                      markDirty();
                    }}
                    checksumProtection={checksumProtection}
                    onChecksumProtectionChange={(v) => {
                      setChecksumProtection(v);
                      markDirty();
                    }}
                    classifyLoading={classifyLoading}
                    classifyResult={classifyResult}
                    classifyError={classifyError}
                    showClassifyResults={showClassifyResults}
                    onAutoDetect={handleAutoDetect}
                    sourceAdvancedDefaultExpanded={shouldExpandSourceAdvanced({
                      mirror,
                      sourceExcludePatterns,
                    })}
                    releaseAdvancedDefaultExpanded={shouldExpandReleaseAdvanced({
                      includePatterns,
                      excludePatterns,
                      checksumProtection,
                    })}
                  />
                )}
                {activeStep === 2 && (
                  <ExecutionStep
                    syncFrequencyMode={syncFrequencyMode}
                    onFrequencyModeChange={(v) => {
                      setSyncFrequencyMode(v);
                      markFrequencyTouched();
                    }}
                    customCron={customCron}
                    onCustomCronChange={handleCustomCronChange}
                    customCronError={customCronError}
                    priority={priority}
                    onPriorityChange={(v) => {
                      setPriority(v);
                      markDirty();
                    }}
                    proxy={proxy}
                    onProxyChange={(v) => {
                      setProxy(v);
                      markDirty();
                    }}
                    syncTimeoutMinutes={syncTimeoutMinutes}
                    onSyncTimeoutChange={(v) => {
                      setSyncTimeoutMinutes(v);
                      markDirty();
                    }}
                    advancedDefaultExpanded={shouldExpandExecutionAdvanced({
                      priority,
                      proxy,
                      syncTimeoutMinutes,
                    })}
                  />
                )}
                {activeStep === 3 && (
                  <StorageStep
                    itemId={editItem?.id ?? createdItemId}
                    justCreated={!isEdit && !!createdItemId}
                    onFinish={handleRequestClose}
                    docks={docks}
                    onToast={onToast}
                    primaryPath={primaryPath}
                    localPathOverride={localPathOverride}
                    onLocalPathOverrideChange={(v) => {
                      setLocalPathOverride(v);
                      markDirty();
                    }}
                  />
                )}
              </>
            )}
          </form>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleRequestClose}>{t('cancel')}</Button>
          {editorMode === 'stepper' && activeStep > 0 && (
            <Button onClick={handleBack}>{t('stepperBack')}</Button>
          )}
          {editorMode === 'stepper' && activeStep < STEP_COUNT - 1 ? (
            <Button variant="contained" onClick={handleNext} disabled={!isStepValid(activeStep)}>
              {t('stepperNext')}
            </Button>
          ) : (
            <Button
              variant="contained"
              onClick={() => void handleSubmit()}
              disabled={!isFormSubmittable(validationValues) || submitting}
            >
              {identityLocked ? t('save') : t('add')}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog
        open={!!typeSwitchDialog}
        onClose={() => setTypeSwitchDialog(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{t('typeSwitchConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('typeSwitchConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTypeSwitchDialog(null)}>{t('cancel')}</Button>
          <Button variant="contained" onClick={confirmTypeSwitch}>
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!previewResult} onClose={handlePreviewCancel} maxWidth="sm" fullWidth>
        <DialogTitle>{t('configPreviewTitle')}</DialogTitle>
        <DialogContent>
          <Box sx={{ mb: 2 }}>
            <FormField label={t('configPreviewChangeType')}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {previewResult?.change_type === 'path_change'
                  ? t('configPreviewPathChange')
                  : previewResult?.change_type === 'structure_change'
                    ? t('configPreviewStructureChange')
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
                <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                  {previewResult.old_path || '—'}
                </Typography>
              </FormField>
              <Box sx={{ mt: 1 }}>
                <FormField label={t('configPreviewNewPath')}>
                  <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>
                    {previewResult.new_path || '—'}
                  </Typography>
                </FormField>
              </Box>
            </Box>
          )}

          {previewResult?.orphan_path && previewResult.orphan_path_exists && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {t('configPreviewOrphanWarning')}
              <Typography variant="body2" sx={{ mt: 0.5, wordBreak: 'break-all' }}>
                {previewResult.orphan_path}
              </Typography>
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={handlePreviewCancel}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handlePreviewConfirm} disabled={submitting}>
            {t('configPreviewConfirm')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={cancelConfirmOpen}
        onClose={() => setCancelConfirmOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>{t('stepperCancelConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('stepperCancelConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCancelConfirmOpen(false)}>{t('cancel')}</Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              setCancelConfirmOpen(false);
              onClose();
            }}
          >
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
