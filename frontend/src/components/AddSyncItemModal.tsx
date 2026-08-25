import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Dock, ReleaseFilter, SyncItem } from '../domain';

export function AddSyncItemModal({
  repoId,
  docks,
  defaultDockId,
  editItem,
  onClose,
  onToast,
  onCreated,
}: {
  repoId: string;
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
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  const ARCH_PATTERNS: Record<string, string> = {
    x64: '.*(x64|amd64|x86_64).*',
    arm64: '.*(arm64|aarch64).*',
    x86: '.*(x86|i386|386).*',
  };

  const platformList = platforms.split(',').map(s => s.trim()).filter(Boolean);
  const patternList = includePatterns.split('\n').map(s => s.trim()).filter(Boolean);

  const toggleOs = (os: string, checked: boolean) => {
    const next = checked ? [...platformList, os] : platformList.filter(p => p !== os);
    setPlatforms(next.join(', '));
  };

  const toggleArch = (arch: string, checked: boolean) => {
    const pattern = ARCH_PATTERNS[arch];
    const next = checked ? [...patternList, pattern] : patternList.filter(p => p !== pattern);
    setIncludePatterns(next.join('\n'));
  };

  useEffect(() => {
    if (!dockId && (defaultDockId || docks.length > 0)) {
      setDockId(defaultDockId || docks[0].id);
    }
  }, [docks, defaultDockId]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const handleSubmit = async () => {
    if (!dockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    try {
      if (isEdit && editItem) {
        const patch: Record<string, any> = {};
        if (itemType === 'repo') {
          if (branch !== editItem.branch) patch.branch = branch;
          if (subdirectory !== (editItem.source_path || '')) patch.source_path = subdirectory;
        }
        if (syncFrequency !== (editItem.sync_frequency || '')) patch.sync_frequency = syncFrequency || null;
        if (itemType === 'release') {
          const filter: ReleaseFilter = {
            platforms: platforms.split(',').map(s => s.trim()).filter(Boolean),
            formats: formats.split(',').map(s => s.trim()).filter(Boolean),
            keep_versions: keepVersions,
            include_patterns: includePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            exclude_patterns: excludePatterns.split('\n').map(s => s.trim()).filter(Boolean),
            checksum_protection: checksumProtection,
          };
          patch.release_filter = filter;
        }
        if (Object.keys(patch).length > 0) {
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
        if (itemType === 'release') {
          const filter: ReleaseFilter = {
            platforms: platforms.split(',').map(s => s.trim()).filter(Boolean),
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
    }
  };

  const showDockSelector = !defaultDockId && !isEdit;

  return (
    <div
      className="modal-overlay"
      onMouseDown={e => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }}
      onClick={e => {
        if (e.target === e.currentTarget && mouseDownPos) {
          const dx = e.clientX - mouseDownPos.x;
          const dy = e.clientY - mouseDownPos.y;
          if (Math.sqrt(dx * dx + dy * dy) < 5) onClose();
        }
        setMouseDownPos(null);
      }}
    >
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '560px' }}>
        <h3 className="modal-title">{isEdit ? t('editSyncItemTitle') : t('addSyncItemTitle')}</h3>

        <div className="form-row">
          <label className="form-label">{t('type')}</label>
          <select className="select" value={itemType} onChange={e => setItemType(e.target.value)} disabled={isEdit}>
            <option value="repo">{t('source')}</option>
            <option value="release">{t('releases')}</option>
          </select>
        </div>

        {itemType === 'repo' && (
          <div className="form-row">
            <label className="form-label">{t('branch')}</label>
            <input className="input" placeholder="main" value={branch} onChange={e => setBranch(e.target.value)} />
          </div>
        )}

        {itemType === 'repo' && (
          <div className="form-row">
            <label className="form-label">{t('subdirectory')}</label>
            <input className="input" placeholder="src/" value={subdirectory} onChange={e => setSubdirectory(e.target.value)} />
            <span className="form-hint">{t('subdirectoryHint')}</span>
          </div>
        )}

        {itemType === 'release' && (
          <>
            <div className="form-row">
              <label className="form-label">{t('releaseKeepVersions')}</label>
              <input className="input" type="number" min={0} value={keepVersions} onChange={e => setKeepVersions(Number(e.target.value))} />
              <span className="form-hint">{t('releaseKeepVersionsHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">{t('releaseOs')}</label>
              <div className="flex-row" style={{ gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                {(['win', 'linux', 'macos'] as const).map(os => (
                  <label key={os} className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={platformList.includes(os)} onChange={e => toggleOs(os, e.target.checked)} />
                    <span>{os === 'win' ? 'Windows' : os === 'linux' ? 'Linux' : 'macOS'}</span>
                  </label>
                ))}
              </div>
              <span className="form-hint">{t('releaseOsHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">{t('releaseArchitecture')}</label>
              <div className="flex-row" style={{ gap: 'var(--space-3)', flexWrap: 'wrap' }}>
                {(['x64', 'arm64', 'x86'] as const).map(arch => (
                  <label key={arch} className="flex-row" style={{ gap: 'var(--space-1)', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={patternList.includes(ARCH_PATTERNS[arch])} onChange={e => toggleArch(arch, e.target.checked)} />
                    <span>{arch === 'x64' ? 'x64 / AMD64' : arch === 'arm64' ? 'ARM64 / Apple Silicon' : 'x86 / i386'}</span>
                  </label>
                ))}
              </div>
              <span className="form-hint">{t('releaseArchitectureHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">{t('releaseFormats')}</label>
              <input className="input" placeholder="exe, msi, dmg, zip" value={formats} onChange={e => setFormats(e.target.value)} />
              <span className="form-hint">{t('releaseFormatsHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">{t('releaseIncludePatterns')}</label>
              <textarea className="input" rows={2} placeholder=".*windows.*" value={includePatterns} onChange={e => setIncludePatterns(e.target.value)} />
              <span className="form-hint">{t('releaseIncludePatternsHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">{t('releaseExcludePatterns')}</label>
              <textarea className="input" rows={2} placeholder=".*-debug.*" value={excludePatterns} onChange={e => setExcludePatterns(e.target.value)} />
              <span className="form-hint">{t('releaseExcludePatternsHint')}</span>
            </div>
            <div className="form-row">
              <label className="form-label">
                <input type="checkbox" checked={checksumProtection} onChange={e => setChecksumProtection(e.target.checked)} style={{ marginRight: 'var(--space-2)' }} />
                {t('releaseChecksumProtection')}
              </label>
              <span className="form-hint">{t('releaseChecksumProtectionHint')}</span>
            </div>
          </>
        )}

        {showDockSelector && (
          <div className="form-row">
            <label className="form-label">{t('selectDock')} <span className="form-hint" style={{ display: 'inline', marginLeft: 'var(--space-1)' }}>{t('selectDockHint')}</span></label>
            <select className="select" value={dockId} onChange={e => setDockId(e.target.value)}>
              {docks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        )}

        <div className="form-row">
          <label className="form-label">{t('syncFrequency')}</label>
          <input className="input" placeholder={t('syncFrequencyPlaceholder')} value={syncFrequency} onChange={e => setSyncFrequency(e.target.value)} />
          <span className="form-hint">{t('syncFrequencyHint')}</span>
        </div>

        <div className="form-actions">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn btn-primary" onClick={handleSubmit} disabled={!dockId}>{isEdit ? t('save') : t('add')}</button>
        </div>
      </div>
    </div>
  );
}
