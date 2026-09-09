import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Dock } from '../domain';

export function RepositoryModal({ onClose, onToast }: { onClose: () => void; onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, refreshRepositories, docks } = useConfig();
  const [url, setUrl] = useState('');
  const [selectedDockId, setSelectedDockId] = useState('');
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);
  const [pathConflictError, setPathConflictError] = useState<string | null>(null);

  useEffect(() => {
    if (docks.length > 0 && !selectedDockId) setSelectedDockId(docks[0].id);
  }, [docks]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  useEffect(() => { setPathConflictError(null); }, [url]);

  const handleAdd = async () => {
    if (!url) return;
    if (!selectedDockId) {
      onToast({ message: t('noDocksAvailable'), type: 'error' });
      return;
    }
    try {
      const repo = await api.createRepository(url);
      await api.addRepoToDock(selectedDockId, repo.id, true);
      await refreshRepositories();
      onToast({ message: t('syncCompleted'), type: 'success' });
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
    <div className="modal-overlay" onMouseDown={e => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }} onClick={e => { if (e.target === e.currentTarget && mouseDownPos) { const dx = e.clientX - mouseDownPos.x; const dy = e.clientY - mouseDownPos.y; if (Math.sqrt(dx * dx + dy * dy) < 5) onClose(); } setMouseDownPos(null); }}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3 className="modal-title">{t('addRepository')}</h3>
        <div className="form-row">
          <label className="form-label">{t('repositoryUrl')}</label>
          <input className="input" placeholder="https://github.com/owner/repo 或 https://gitlab.com/owner/repo" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && url) handleAdd(); }} />
        </div>
        <div className="form-row">
          <label className="form-label">{t('selectDock')}</label>
          {docks.length > 0 ? (
            <select className="select" value={selectedDockId} onChange={e => setSelectedDockId(e.target.value)}>
              {docks.map((d: Dock) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          ) : (
            <span className="form-hint">{t('noDocksAvailable')}</span>
          )}
          <span className="form-hint">{t('selectDockHint')}</span>
        </div>
        {pathConflictError && (
          <div className="form-hint" style={{ color: 'var(--danger)', marginTop: 'var(--space-2)' }}>
            <strong>{t('pathConflictDetected')}</strong>
            <p style={{ marginTop: 'var(--space-1)' }}>{t('pathConflictHint')}</p>
            <code style={{ display: 'block', marginTop: 'var(--space-1)', fontSize: 'var(--font-size-sm)' }}>{pathConflictError}</code>
          </div>
        )}
        <div className="form-actions">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn btn-primary" onClick={handleAdd} disabled={!url || !selectedDockId}>{t('add')}</button>
        </div>
      </div>
    </div>
  );
}
