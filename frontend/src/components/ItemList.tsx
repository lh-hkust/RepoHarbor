import { useConfig } from '../context/ConfigContext';
import { useState } from 'react';
import { api } from '../api';

export function ItemList({ onSelectItem }: { onSelectItem: (id: string) => void }) {
  const { items, refreshItems } = useConfig();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('');

  const filtered = filter ? items.filter((i) => i.last_status === filter) : items;

  const handleSync = async (itemId: string) => {
    const previews = await api.preview([itemId]);
    const preview = previews[0];
    if (preview.exceptions.length === 0) {
      await api.execute(preview.preview_id);
    } else {
      const ok = confirm(`Sync paused: ${preview.exceptions.length} exception(s) found. Continue?`);
      if (ok) {
        await api.execute(preview.preview_id, true);
      } else {
        await api.cancel(preview.preview_id);
      }
    }
    await refreshItems();
  };

  return (
    <div className="item-list">
      <div style={{ marginBottom: '8px' }}>
        <button className="btn" onClick={() => setFilter('')}>All</button>
        <button className="btn" onClick={() => setFilter('success')}>Success</button>
        <button className="btn" onClick={() => setFilter('failed')}>Failed</button>
      </div>
      {filtered.map((item) => (
        <div
          key={item.id}
          className={`item-row ${selectedId === item.id ? 'selected' : ''}`}
          draggable
          onDragStart={(e) => e.dataTransfer.setData('text/plain', item.id)}
          onClick={() => {
            setSelectedId(item.id);
            onSelectItem(item.id);
          }}
        >
          <span className={`status-icon ${item.last_status || 'never'}`} />
          <span style={{ flex: 1 }}>{item.source_url}</span>
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.8em' }}>
            {item.last_synced_at ? new Date(item.last_synced_at).toLocaleString() : 'Never'}
          </span>
          <button className="btn btn-primary" onClick={(e) => { e.stopPropagation(); handleSync(item.id); }}>
            Sync
          </button>
        </div>
      ))}
    </div>
  );
}
