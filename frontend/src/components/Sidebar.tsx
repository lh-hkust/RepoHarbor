import { useConfig } from '../context/ConfigContext';
import { FolderTree } from './FolderTree';
import { useState } from 'react';
import { FolderPickerModal } from './FolderPickerModal';
import { MoveConfirmModal } from './MoveConfirmModal';
import { api } from '../api';

export function Sidebar({ onToast }: { onToast: (toast: { message: string; type: 'success' | 'error' }) => void }) {
  const { roots, refresh, refreshItems, selectedRoot, setSelectedRoot, selectedGroup, setSelectedGroup } = useConfig();
  const [showPicker, setShowPicker] = useState(false);
  const [moveTarget, setMoveTarget] = useState<{ itemId: string; rootId: string } | null>(null);

  const handleMoveItem = (itemId: string, rootId: string) => {
    setMoveTarget({ itemId, rootId });
  };

  const handleMoveConfirm = async (moveFiles: boolean) => {
    if (!moveTarget) return;
    const { itemId, rootId } = moveTarget;
    setMoveTarget(null);
    try {
      await api.moveItem(itemId, rootId, '', moveFiles);
      onToast({
        message: moveFiles ? 'Move started (files moving in background)' : 'Source moved (task only)',
        type: 'success',
      });
      await refreshItems({ root_id: rootId });
    } catch (e) {
      onToast({ message: `Failed to move: ${e instanceof Error ? e.message : e}`, type: 'error' });
    }
  };

  return (
    <div className="sidebar">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px' }}>
        <span>Roots</span>
        <button className="btn" onClick={() => setShowPicker(true)}>+ Add</button>
      </div>
      <FolderTree
        roots={roots}
        selectedRoot={selectedRoot}
        selectedGroup={selectedGroup}
        onSelect={(rootId, group) => {
          setSelectedRoot(rootId);
          setSelectedGroup(group);
          if (group) {
            refreshItems({ folder_group: group });
          } else {
            refreshItems({ root_id: rootId });
          }
        }}
        onMoveItem={handleMoveItem}
      />
      {showPicker && (
        <FolderPickerModal
          onSelect={async (path) => {
            try {
              await api.createRoot(path);
              await refresh();
            } catch (e) {
              onToast({ message: `Failed to add root: ${e instanceof Error ? e.message : e}`, type: 'error' });
            }
            setShowPicker(false);
          }}
          onClose={() => setShowPicker(false)}
        />
      )}
      {moveTarget && (
        <MoveConfirmModal onConfirm={handleMoveConfirm} onClose={() => setMoveTarget(null)} />
      )}
    </div>
  );
}
