import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

export function DetailPanel({ itemId }: { itemId: string | null }) {
  const { items, refreshItems } = useConfig();
  const item = items.find((i) => i.id === itemId);

  if (!item) return <div className="detail-panel">Select an item</div>;

  const toggleMirror = async () => {
    await api.updateItem(item.id, { mirror: !item.mirror });
    await refreshItems();
  };

  return (
    <div className="detail-panel">
      <h3>{item.source_url}</h3>
      <p>Branch: {item.branch || 'default'}</p>
      <p>Type: {item.item_type}</p>
      <p>Commit: {item.last_commit || 'none'}</p>
      <label>
        <input type="checkbox" checked={item.mirror} onChange={toggleMirror} /> Mirror mode
      </label>
    </div>
  );
}
