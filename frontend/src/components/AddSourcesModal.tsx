import { useState } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';

export function AddSourcesModal({ onClose, onToast }: { onClose: () => void; onToast: (toast: { message: string; type: 'success' | 'error' }) => void }) {
  const { roots, refreshItems, selectedRoot } = useConfig();
  const [urls, setUrls] = useState('');
  const [rootId, setRootId] = useState(selectedRoot ?? '');
  const [folderGroup, setFolderGroup] = useState('');
  const [syncType, setSyncType] = useState('repo');
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  const handleAdd = async () => {
    const urlList = urls.split('\n').map((u) => u.trim()).filter((u) => u.startsWith('https://github.com/'));
    if (urlList.length === 0 || !rootId) return;
    try {
      if (syncType === 'both') {
        await Promise.all([
          api.createItems(urlList, rootId, folderGroup, 'repo'),
          api.createItems(urlList, rootId, folderGroup, 'release'),
        ]);
      } else {
        await api.createItems(urlList, rootId, folderGroup, syncType);
      }
      await refreshItems(selectedRoot ? { root_id: selectedRoot } : undefined);
      onClose();
    } catch (e) {
      onToast({ message: `Failed to add sources: ${e instanceof Error ? e.message : e}`, type: 'error' });
    }
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownPos) { const dx = e.clientX - mouseDownPos.x; const dy = e.clientY - mouseDownPos.y; if (Math.sqrt(dx * dx + dy * dy) < 5) onClose(); } setMouseDownPos(null); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add Sources</h3>
        <textarea value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="https://github.com/user/repo" rows={5} style={{ width: '100%' }} />
        <select value={rootId} onChange={(e) => setRootId(e.target.value)}>
          <option value="">Select root...</option>
          {roots.map((r) => <option key={r.id} value={r.id}>{r.path}</option>)}
        </select>
        <input value={folderGroup} onChange={(e) => setFolderGroup(e.target.value)} placeholder="folder group" />
        <select value={syncType} onChange={(e) => setSyncType(e.target.value)}>
          <option value="repo">Source Code</option>
          <option value="release">Releases</option>
          <option value="both">Both</option>
        </select>
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleAdd}>Add</button>
        </div>
      </div>
    </div>
  );
}
