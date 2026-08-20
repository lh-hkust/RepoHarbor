import { useState } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

export function RepositoryModal({ onClose, onToast }: { onClose: () => void; onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { selectedDock, refreshRepositories } = useConfig();
  const [url, setUrl] = useState('');

  const handleAdd = async () => {
    if (!selectedDock) { onToast({ message: 'Select a dock first', type: 'error' }); return; }
    try {
      const repo = await api.createRepository(url);
      await api.addRepoToDock(selectedDock, repo.id, true);
      await refreshRepositories(selectedDock);
      onToast({ message: 'Repository added', type: 'success' });
      onClose();
    } catch (e) {
      onToast({ message: `Failed: ${e instanceof Error ? e.message : e}`, type: 'error' });
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>添加仓库</h3>
        <input className="input" placeholder="https://github.com/owner/repo" value={url} onChange={e => setUrl(e.target.value)} />
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={handleAdd} disabled={!url}>添加</button>
        </div>
      </div>
    </div>
  );
}
