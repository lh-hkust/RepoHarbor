import { useState, useEffect } from 'react';
import { api } from '../api';
import { DirEntry } from '../domain';

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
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
      const res = await api.canonicalize(p);
      return res.path;
    } catch {
      return normalizePath(p);
    }
  };

  const checkDriveExists = async (p: string): Promise<boolean> => {
    const winMatch = p.match(/^([A-Za-z]:[\\/])/);
    const root = winMatch ? winMatch[1] : '/';
    try {
      await api.browse(root);
      return true;
    } catch {
      return false;
    }
  };

  const loadDir = async (p: string) => {
    const normalized = normalizePath(p);
    try {
      const e = await api.browse(normalized);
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

  const handleCreate = async () => {
    setCreating(true);
    try {
      await api.mkdir(path);
      setNotExist(false);
      setDriveNotExist(false);
      setCreating(false);
    } catch (e) {
      alert(`Failed to create folder: ${e instanceof Error ? e.message : e}`);
      setCreating(false);
    }
  };

  const handleSelect = async () => {
    const normalized = normalizePath(path);
    try {
      await api.browse(normalized);
      const canonical = await canonicalizePath(normalized);
      onSelect(canonical);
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
        <h3>Select Folder</h3>
        <input value={path} onChange={(e) => { setPath(e.target.value); setNotExist(false); setDriveNotExist(false); }} onKeyDown={(e) => { if (e.key === 'Enter') loadDir(path); }} style={{ width: '100%', marginBottom: '8px' }} />
        {driveNotExist && (
          <div style={{ marginBottom: '8px', padding: '8px', background: 'var(--bg-secondary)', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Drive does not exist.</span>
          </div>
        )}
        {notExist && (
          <div style={{ marginBottom: '8px', padding: '8px', background: 'var(--bg-secondary)', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Folder does not exist.</span>
            <button className="btn btn-primary" disabled={creating} onClick={handleCreate}>
              {creating ? 'Creating...' : 'Create Folder'}
            </button>
          </div>
        )}
        <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border-color)' }}>
          {entries.map((e) => (
            <div key={e.name} className="tree-node" onClick={() => { const sep = /^[A-Za-z]:[\\/]/.test(path) ? '\\' : '/'; const newPath = path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + sep + e.name; loadDir(newPath); }}>
              📁 {e.name}
            </div>
          ))}
        </div>
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleSelect}>Select</button>
        </div>
      </div>
    </div>
  );
}
