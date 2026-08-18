import { useConfig } from '../context/ConfigContext';
import { FolderTree } from './FolderTree';
import { useState } from 'react';
import { FolderPickerModal } from './FolderPickerModal';
import { api } from '../api';

export function Sidebar() {
  const { roots, refresh, refreshItems } = useConfig();
  const [showPicker, setShowPicker] = useState(false);
  const [selectedRoot, setSelectedRoot] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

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
      />
      {showPicker && (
        <FolderPickerModal
          onSelect={async (path) => {
            await api.createRoot(path);
            await refresh();
            setShowPicker(false);
          }}
          onClose={() => setShowPicker(false)}
        />
      )}
    </div>
  );
}
