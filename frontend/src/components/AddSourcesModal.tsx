import { useState } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';

export function AddSourcesModal({ onClose }: { onClose: () => void }) {
  const { roots, refreshItems } = useConfig();
  const [urls, setUrls] = useState('');
  const [rootId, setRootId] = useState('');
  const [folderGroup, setFolderGroup] = useState('');

  const handleAdd = async () => {
    const urlList = urls.split('\n').map((u) => u.trim()).filter((u) => u.startsWith('https://github.com/'));
    if (urlList.length === 0 || !rootId) return;
    await api.createItems(urlList, rootId, folderGroup);
    await refreshItems();
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add Sources</h3>
        <textarea value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="https://github.com/user/repo" rows={5} style={{ width: '100%' }} />
        <select value={rootId} onChange={(e) => setRootId(e.target.value)}>
          <option value="">Select root...</option>
          {roots.map((r) => <option key={r.id} value={r.id}>{r.path}</option>)}
        </select>
        <input value={folderGroup} onChange={(e) => setFolderGroup(e.target.value)} placeholder="folder group" />
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleAdd}>Add</button>
        </div>
      </div>
    </div>
  );
}
