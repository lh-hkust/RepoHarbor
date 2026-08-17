import { useState, useEffect } from 'react';
import { api } from '../api';
import { DirEntry } from '../domain';

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
  const [path, setPath] = useState('C:\\');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [valid, setValid] = useState(false);

  const loadDir = async (p: string) => {
    try {
      const e = await api.browse(p);
      setEntries(e.filter((x) => x.is_dir));
      setPath(p);
      setValid(true);
    } catch {
      setValid(false);
    }
  };

  useEffect(() => { loadDir(path); }, []);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Select Folder</h3>
        <input value={path} onChange={(e) => setPath(e.target.value)} style={{ width: '100%', marginBottom: '8px' }} />
        <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border-color)' }}>
          {entries.map((e) => (
            <div key={e.name} className="tree-node" onClick={() => loadDir(path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + '/' + e.name)}>
              📁 {e.name}
            </div>
          ))}
        </div>
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!valid} onClick={() => onSelect(path)}>Select</button>
        </div>
      </div>
    </div>
  );
}
