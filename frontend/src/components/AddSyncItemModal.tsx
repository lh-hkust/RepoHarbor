import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Dock, ReleaseFilter } from '../domain';

export function AddSyncItemModal({
  repoId,
  docks,
  onClose,
  onToast,
  onCreated,
}: {
  repoId: string;
  docks: Dock[];
  onClose: () => void;
  onToast: (t: { message: string; type: 'success' | 'error' }) => void;
  onCreated: () => Promise<void>;
}) {
  const { t } = useConfig();
  const [itemType, setItemType] = useState('repo');
  const [branch, setBranch] = useState('main');
  const [dockId, setDockId] = useState('');
  const [subdirectory, setSubdirectory] = useState('');
  const [syncFrequency, setSyncFrequency] = useState('');
  const [keepVersions, setKeepVersions] = useState(3);
  const [platforms, setPlatforms] = useState('');
  const [formats, setFormats] = useState('');
  const [includePatterns, setIncludePatterns] = useState('');
  const [excludePatterns, setExcludePatterns] = useState('');
  const [checksumProtection, setChecksumProtection] = useState(false);
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (docks.length > 0 && !dockId) setDockId(docks[0].id);
  }, [docks]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const handleCreate = async () => {
    if (!dockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    try {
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
      await onCreated();
      onToast({ message: t('syncCompleted'), type: 'success' });
      onClose();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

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
        <h3 className="modal-title">{t('addSyncItemTitle')}</h3>

        <div className="form-row">
          <label className="form-label">{t('type')}</label>
          <select className="select" value={itemType} onChange={e => setItemType(e.target.value)}>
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
              <label className="form-label">{t('releasePlatforms')}</label>
              <input className="input" placeholder="win, linux, macos" value={platforms} onChange={e => setPlatforms(e.target.value)} />
              <span className="form-hint">{t('releasePlatformsHint')}</span>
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

        <div className="form-row">
          <label className="form-label">{t('selectDock')} <span className="form-hint" style={{ display: 'inline', marginLeft: 'var(--space-1)' }}>{t('selectDockHint')}</span></label>
          <select className="select" value={dockId} onChange={e => setDockId(e.target.value)}>
            {docks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>

        <div className="form-row">
          <label className="form-label">{t('syncFrequency')}</label>
          <input className="input" placeholder={t('syncFrequencyPlaceholder')} value={syncFrequency} onChange={e => setSyncFrequency(e.target.value)} />
          <span className="form-hint">{t('syncFrequencyHint')}</span>
        </div>

        <div className="form-actions">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn btn-primary" onClick={handleCreate} disabled={!dockId}>{t('add')}</button>
        </div>
      </div>
    </div>
  );
}
