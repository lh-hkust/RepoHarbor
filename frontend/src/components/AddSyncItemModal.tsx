import { useState, useEffect } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  FormControl,
  FormControlLabel,
  MenuItem,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Dock, ReleaseFilter, SyncItem, ClassifyResponse, ConfigPreviewResult, BranchInfo } from '../domain';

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
}: {
  repoId: string;
  owner: string;
  repo: string;
  docks: Dock[];
  defaultDockId?: string;
  editItem?: SyncItem;
  onClose: () => void;
  onToast: (t: { message: string; type: 'success' | 'error' }) => void;
  onCreated: () => Promise<void>;
}) {
  const { t } = useConfig();
  const isEdit = !!editItem;
  const [itemType, setItemType] = useState(editItem?.item_type || 'repo');
  const [branch, setBranch] = useState(editItem?.branch || 'main');
  const [dockId, setDockId] = useState(editItem?.dock_id || defaultDockId || '');
  const [subdirectory, setSubdirectory] = useState(editItem?.source_path || '');
  const [syncFrequency, setSyncFrequency] = useState(editItem?.sync_frequency || '');
  const [keepVersions, setKeepVersions] = useState(editItem?.release_filter?.keep_versions ?? 3);
  const [platforms, setPlatforms] = useState(editItem?.release_filter?.platforms.join(', ') || '');
  const [formats, setFormats] = useState(editItem?.release_filter?.formats.join(', ') || '');
  const [includePatterns, setIncludePatterns] = useState(editItem?.release_filter?.include_patterns.join('\n') || '');
  const [excludePatterns, setExcludePatterns] = useState(editItem?.release_filter?.exclude_patterns.join('\n') || '');
  const [checksumProtection, setChecksumProtection] = useState(editItem?.release_filter?.checksum_protection ?? false);
  const [architectures, setArchitectures] = useState(editItem?.release_filter?.architectures?.join(', ') || '');
  const [priority, setPriority] = useState(editItem?.priority ?? 0);
  const [classifyLoading, setClassifyLoading] = useState(false);
  const [classifyResult, setClassifyResult] = useState<ClassifyResponse | null>(null);
  const [classifyError, setClassifyError] = useState<string | null>(null);
  const [showClassifyResults, setShowClassifyResults] = useState(false);
  const [previewResult, setPreviewResult] = useState<ConfigPreviewResult | null>(null);
  const [previewPatch, setPreviewPatch] = useState<Record<string, any> | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [branches, setBranches] = useState<string[]>([]);
  const [defaultBranch, setDefaultBranch] = useState<string | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchError, setBranchError] = useState(false);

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

  useEffect(() => {
    if (!dockId && (defaultDockId || docks.length > 0)) {
      setDockId(defaultDockId || docks[0].id);
    }
  }, [docks, defaultDockId]);

  useEffect(() => {
    if (!repoId) return;
    let cancelled = false;
    setBranchLoading(true);
    setBranchError(false);
    api.listBranches(repoId)
      .then((result: BranchInfo) => {
        if (cancelled) return;
        setBranches(result.branches);
        setDefaultBranch(result.default_branch);
        setTruncated(result.truncated);
        setBranchError(result.error);
        if (result.default_branch && !editItem?.branch) {
          setBranch(result.default_branch);
        } else if (result.branches.length > 0 && !editItem?.branch) {
          setBranch(result.branches[0]);
        }
      })
      .catch(() => { if (!cancelled) setBranchError(true); })
      .finally(() => { if (!cancelled) setBranchLoading(false); });
    return () => { cancelled = true; };
  }, [repoId, editItem?.branch]);

  const handleSubmit = async () => {
    if (!dockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    try {
      if (isEdit && editItem) {
        const patch: Record<string, any> = {};
        if (itemType === 'repo') {
          if (branch !== editItem.branch) patch.branch = branch;
          if (subdirectory !== (editItem.source_path || '')) patch.source_path = subdirectory;
        }
        if (syncFrequency !== (editItem.sync_frequency || '')) patch.sync_frequency = syncFrequency || null;
        if (priority !== (editItem.priority ?? 0)) patch.priority = priority;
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
          patch.release_filter = filter;
        }
        if (Object.keys(patch).length > 0) {
          const preview = await api.configPreviewSyncItem(editItem.id, patch);
          if (preview.has_impact) {
            setPreviewResult(preview);
            setPreviewPatch(patch);
            setSubmitting(false);
            return;
          }
          await api.updateSyncItem(editItem.id, patch);
        }
      } else {
        const item = await api.createSyncItem(
          repoId,
          dockId,
          itemType,
          itemType === 'repo' ? branch : undefined,
          subdirectory || undefined,
        );
        if (syncFrequency) {
          await api.updateSyncItem(item.id, { sync_frequency: syncFrequency });
        }
        if (priority !== 0) {
          await api.updateSyncItem(item.id, { priority });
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
          await api.updateSyncItem(item.id, { release_filter: filter });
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
      await api.updateSyncItem(editItem.id, previewPatch);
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

  const showDockSelector = !defaultDockId && !isEdit;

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

  return (
    <>
      <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>{isEdit ? t('editSyncItemTitle') : t('addSyncItemTitle')}</DialogTitle>
        <DialogContent>
          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('type')}</Typography>
            <FormControl fullWidth>
              <Select value={itemType} onChange={e => setItemType(e.target.value)} disabled={isEdit}>
                <MenuItem value="repo">{t('source')}</MenuItem>
                <MenuItem value="release">{t('releases')}</MenuItem>
              </Select>
            </FormControl>
          </Box>

          {itemType === 'repo' && (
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
                      branchError ? t('branchListUnavailable') :
                      truncated ? t('branchListTruncated') : undefined
                    }
                  />
                )}
              />
            </Box>
          )}

          {itemType === 'repo' && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('subdirectory')}</Typography>
              <TextField fullWidth placeholder="src/" value={subdirectory} onChange={e => setSubdirectory(e.target.value)} />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('subdirectoryHint')}</Typography>
            </Box>
          )}

          {itemType === 'release' && (
            <>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseKeepVersions')}</Typography>
                <TextField fullWidth type="number" slotProps={{ htmlInput: { min: 0 } }} value={keepVersions} onChange={e => setKeepVersions(Number(e.target.value))} />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseKeepVersionsHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Button variant="outlined" onClick={handleAutoDetect} disabled={classifyLoading} fullWidth>
                  {classifyLoading ? t('autoDetecting') : t('autoDetect')}
                </Button>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('autoDetectHint')}</Typography>
              </Box>
              {showClassifyResults && (
                <Box sx={{ mb: 2 }}>
                  <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('autoDetectResults')}</Typography>
                  <Box sx={{ maxHeight: 200, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1, p: 1 }}>
                    {classifyLoading && <Typography variant="body2">{t('autoDetecting')}</Typography>}
                    {classifyError && <Typography variant="body2" sx={{ color: 'error.main' }}>{t('autoDetectError')}: {classifyError}</Typography>}
                    {classifyResult && classifyResult.assets.length === 0 && <Typography variant="body2">{t('autoDetectNoResults')}</Typography>}
                    {classifyResult && classifyResult.assets.length > 0 && (
                      <TableContainer>
                        <Table size="small" sx={{ width: '100%' }}>
                          <TableHead>
                            <TableRow>
                              <TableCell>File</TableCell>
                              <TableCell align="center">OS</TableCell>
                              <TableCell align="center">Arch</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {classifyResult.assets.map((asset, i) => (
                              <TableRow key={i}>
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
                </Box>
              )}
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseOs')}</Typography>
                <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                  {(['win', 'linux', 'macos'] as const).map(os => (
                    <FormControlLabel
                      key={os}
                      control={<Checkbox checked={platformList.includes(os)} onChange={e => toggleOs(os, e.target.checked)} size="small" />}
                      label={os === 'win' ? 'Windows' : os === 'linux' ? 'Linux' : 'macOS'}
                    />
                  ))}
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseOsHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseArchitecture')}</Typography>
                <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                  {(['x64', 'arm64', 'x86'] as const).map(arch => (
                    <FormControlLabel
                      key={arch}
                      control={<Checkbox checked={archList.includes(arch)} onChange={e => toggleArch(arch, e.target.checked)} size="small" />}
                      label={arch === 'x64' ? 'x64 / AMD64' : arch === 'arm64' ? 'ARM64 / Apple Silicon' : 'x86 / i386'}
                    />
                  ))}
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseArchitectureHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseFormats')}</Typography>
                <TextField fullWidth placeholder="exe, msi, dmg, zip" value={formats} onChange={e => setFormats(e.target.value)} />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseFormatsHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseIncludePatterns')}</Typography>
                <TextField fullWidth multiline rows={2} placeholder=".*windows.*" value={includePatterns} onChange={e => setIncludePatterns(e.target.value)} />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseIncludePatternsHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('releaseExcludePatterns')}</Typography>
                <TextField fullWidth multiline rows={2} placeholder=".*-debug.*" value={excludePatterns} onChange={e => setExcludePatterns(e.target.value)} />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseExcludePatternsHint')}</Typography>
              </Box>
              <Box sx={{ mb: 2 }}>
                <FormControlLabel
                  control={<Checkbox checked={checksumProtection} onChange={e => setChecksumProtection(e.target.checked)} />}
                  label={t('releaseChecksumProtection')}
                />
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('releaseChecksumProtectionHint')}</Typography>
              </Box>
            </>
          )}

          {showDockSelector && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>
                {t('selectDock')} <Typography component="span" variant="caption" color="text.secondary">{t('selectDockHint')}</Typography>
              </Typography>
              <FormControl fullWidth>
                <Select value={dockId} onChange={e => setDockId(e.target.value)}>
                  {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                </Select>
              </FormControl>
            </Box>
          )}

          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('syncFrequency')}</Typography>
            <TextField fullWidth placeholder={t('syncFrequencyPlaceholder')} value={syncFrequency} onChange={e => setSyncFrequency(e.target.value)} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('syncFrequencyHint')}</Typography>
          </Box>

          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('priority')}</Typography>
            <FormControl fullWidth>
              <Select value={priority} onChange={e => setPriority(Number(e.target.value))}>
                <MenuItem value={0}>{t('priorityNormal')}</MenuItem>
                <MenuItem value={1}>{t('priorityHigh')}</MenuItem>
                <MenuItem value={2}>{t('priorityMedium')}</MenuItem>
                <MenuItem value={3}>{t('priorityLow')}</MenuItem>
              </Select>
            </FormControl>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>{t('priorityHint')}</Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handleSubmit} disabled={!dockId || submitting}>{isEdit ? t('save') : t('add')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={!!previewResult} onClose={handlePreviewCancel} maxWidth="xs" fullWidth>
        <DialogTitle>{t('configPreviewTitle')}</DialogTitle>
        <DialogContent>
          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('configPreviewChangeType')}</Typography>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              {previewResult?.change_type === 'path_change' ? t('configPreviewPathChange')
                : previewResult?.change_type === 'structure_change' ? t('configPreviewStructureChange')
                : t('configPreviewNoImpact')}
            </Typography>
          </Box>

          {previewResult && previewResult.dangerous_fields_changed.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('configPreviewDangerousFields')}</Typography>
              <Box sx={{ p: 1, bgcolor: 'custom.surface2', borderRadius: 1 }}>
                <Box component="ul" sx={{ m: 0, pl: 2 }}>
                  {previewResult.dangerous_fields_changed.map((f, i) => (
                    <Box component="li" key={i} sx={{ mb: 0.5 }}>
                      <Typography variant="body2">{f}</Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
          )}

          {previewResult?.path_changed && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, display: 'block' }}>{t('configPreviewOldPath')}</Typography>
              <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>{previewResult.old_path || '—'}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 500, mb: 0.5, mt: 1, display: 'block' }}>{t('configPreviewNewPath')}</Typography>
              <Typography variant="body2" sx={{ wordBreak: 'break-all' }}>{previewResult.new_path || '—'}</Typography>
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
    </>
  );
}
