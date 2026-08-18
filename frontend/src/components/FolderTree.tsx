import { RootDirectory } from '../domain';

interface Props {
  roots: RootDirectory[];
  selectedRoot: string | null;
  selectedGroup: string | null;
  onSelect: (rootId: string, group: string | null) => void;
  onMoveItem: (itemId: string, rootId: string) => void;
}

export function FolderTree({ roots, selectedRoot, selectedGroup, onSelect, onMoveItem }: Props) {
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
                onMoveItem(itemId, root.id);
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
