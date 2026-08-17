import { RootDirectory } from '../domain';
import { api } from '../api';

interface Props {
  roots: RootDirectory[];
  selectedRoot: string | null;
  selectedGroup: string | null;
  onSelect: (rootId: string, group: string | null) => void;
}

export function FolderTree({ roots, selectedRoot, selectedGroup, onSelect }: Props) {
  return (
    <div>
      {roots.map((root) => (
        <div key={root.id}>
          <div
            className={`tree-node ${selectedRoot === root.id && !selectedGroup ? 'selected' : ''}`}
            onClick={() => onSelect(root.id, null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const itemId = e.dataTransfer.getData('text/plain');
              if (itemId) {
                api.moveItem(itemId, root.id, '', true);
              }
            }}
          >
            📁 {root.path}
          </div>
        </div>
      ))}
    </div>
  );
}
