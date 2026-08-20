import { useState } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';

export function DockModal({ onClose, onToast }: { onClose: () => void; onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { refresh } = useConfig();
  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [namingStrategy, setNamingStrategy] = useState('{owner}/{repo}');
  const [showPicker, setShowPicker] = useState(false);

  const handleCreate = async () => {
    try {
      await api.createDock(name, rootPath, namingStrategy);
      await refresh();
      onToast({ message: 'Dock created', type: 'success' });
      onClose();
    } catch (e) {
      onToast({ message: `Failed: ${e instanceof Error ? e.message : e}`, type: 'error' });
    }
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <h3>新建渡口</h3>
        <input className="input" placeholder="名称" value={name} onChange={e => setName(e.target.value)} />
        <div style={{ display: 'flex', gap: '4px' }}>
          <input className="input" placeholder="根目录路径" value={rootPath} onChange={e => setRootPath(e.target.value)} />
          <button className="btn" onClick={() => setShowPicker(true)}>...</button>
        </div>
        <input className="input" placeholder="命名策略" value={namingStrategy} onChange={e => setNamingStrategy(e.target.value)} />
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={handleCreate} disabled={!name || !rootPath}>创建</button>
        </div>
        {showPicker && <FolderPickerModal onSelect={setRootPath} onClose={() => setShowPicker(false)} />}
      </div>
    </div>
  );
}
