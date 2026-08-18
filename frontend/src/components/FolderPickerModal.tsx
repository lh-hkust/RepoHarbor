import { useState, useEffect } from 'react';
import { api } from '../api';
import { DirEntry } from '../domain';

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
  const [path, setPath] = useState('C:\\');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [notExist, setNotExist] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadDir = async (p: string) => {
    try {
      const e = await api.browse(p);
      setEntries(e.filter((x) => x.is_dir));
      setPath(p);
      setNotExist(false);
    } catch {
      setNotExist(true);
      setEntries([]);
    }
  };

  useEffect(() => { loadDir(path); }, []);

  const handleCreate = async () => {
    setCreating(true);
    try {
      await api.mkdir(path);
      setNotExist(false);
      setCreating(false);
    } catch (e) {
      alert(`Failed to create folder: ${e instanceof Error ? e.message : e}`);
      setCreating(false);
    }
  };

  const handleSelect = async () => {
    try {
      await api.browse(path);
      onSelect(path);
    } catch {
      setNotExist(true);
      setEntries([]);
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Select Folder</h3>
        <input value={path} onChange={(e) => { setPath(e.target.value); setNotExist(false); }} onKeyDown={(e) => { if (e.key === 'Enter') loadDir(path); }} style={{ width: '100%', marginBottom: '8px' }} />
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
            <div key={e.name} className="tree-node" onClick={() => loadDir(path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + '/' + e.name)}>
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
