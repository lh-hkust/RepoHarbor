import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DirEntry } from '../domain';

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
  const { t } = useConfig();
  const [path, setPath] = useState('C:\\');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [notExist, setNotExist] = useState(false);
  const [driveNotExist, setDriveNotExist] = useState(false);
  const [creating, setCreating] = useState(false);
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  const normalizePath = (p: string): string => {
    const isWindows = /^[A-Za-z]:[\\/]/.test(p);
    if (isWindows) {
      const normalized = p.replace(/\//g, '\\');
      return normalized.charAt(0).toUpperCase() + normalized.slice(1);
    }
    return p.replace(/\\/g, '/');
  };

  const canonicalizePath = async (p: string): Promise<string> => {
    try {
      const res = await api.systemCanonical(p);
      return res.path;
    } catch {
      return normalizePath(p);
    }
  };

  const checkDriveExists = async (p: string): Promise<boolean> => {
    const winMatch = p.match(/^([A-Za-z]:[\\/])/);
    const root = winMatch ? winMatch[1] : '/';
    try {
      await api.systemBrowse(root);
      return true;
    } catch {
      return false;
    }
  };

  const loadDir = async (p: string) => {
    const normalized = normalizePath(p);
    try {
      const e = await api.systemBrowse(normalized);
      setEntries(e.filter((x) => x.is_dir));
      const canonical = await canonicalizePath(normalized);
      setPath(canonical);
      setNotExist(false);
      setDriveNotExist(false);
    } catch {
      const driveOk = await checkDriveExists(p);
      setNotExist(driveOk);
      setDriveNotExist(!driveOk);
      setEntries([]);
    }
  };

  useEffect(() => { loadDir(path); }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      await api.systemMkdir(path);
      setNotExist(false);
      setDriveNotExist(false);
      setCreating(false);
    } catch (e) {
      alert(`${e instanceof Error ? e.message : String(e)}`);
      setCreating(false);
    }
  };

  const handleSelect = async () => {
    const normalized = normalizePath(path);
    try {
      await api.systemBrowse(normalized);
      const canonical = await canonicalizePath(normalized);
      onSelect(canonical);
      onClose();
    } catch {
      const driveOk = await checkDriveExists(path);
      setNotExist(driveOk);
      setDriveNotExist(!driveOk);
      setEntries([]);
    }
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownPos) { const dx = e.clientX - mouseDownPos.x; const dy = e.clientY - mouseDownPos.y; if (Math.sqrt(dx * dx + dy * dy) < 5) onClose(); } setMouseDownPos(null); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{t('selectFolder')}</h3>
        <input className="input" value={path} onChange={e => { setPath(e.target.value); setNotExist(false); setDriveNotExist(false); }} onKeyDown={e => { if (e.key === 'Enter') loadDir(path); }} />
        {driveNotExist && (
          <div className="mt-2" style={{ padding: 'var(--space-2)', background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <span className="text-secondary text-sm">{t('driveNotExist')}</span>
          </div>
        )}
        {notExist && (
          <div className="mt-2" style={{ padding: 'var(--space-2)', background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <span className="text-secondary text-sm">{t('folderNotExist')}</span>
            <button className="btn btn-primary btn-sm" disabled={creating} onClick={handleCreate}>
              {creating ? t('creating') : t('createFolder')}
            </button>
          </div>
        )}
        <div className="mt-2" style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
          {entries.map((e) => (
            <div key={e.name} className="tree-node" onClick={() => { const sep = /^[A-Za-z]:[\\/]/.test(path) ? '\\' : '/'; const newPath = path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + sep + e.name; loadDir(newPath); }}>
              {e.name}
            </div>
          ))}
        </div>
        <div className="form-actions">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn btn-primary" onClick={handleSelect}>{t('selectFolder')}</button>
        </div>
      </div>
    </div>
  );
}
