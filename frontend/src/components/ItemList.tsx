import { useConfig } from '../context/ConfigContext';
import { useState } from 'react';
import { api } from '../api';

type ToastFn = (toast: { message: string; type: 'success' | 'error' }) => void;

export function ItemList({ onSelectItem, onToast }: { onSelectItem: (id: string) => void; onToast: ToastFn }) {
  const { items, refreshItems } = useConfig();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>('');
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = filter ? items.filter((i) => i.last_status === filter) : items;

  const handleDelete = async (itemId: string) => {
    if (!confirm('Delete this source?')) return;
    setDeletingId(itemId);
    try {
      await api.deleteItem(itemId);
      onToast({ message: 'Source deleted', type: 'success' });
    } catch (e) {
      onToast({ message: e instanceof Error ? e.message : 'Delete failed', type: 'error' });
    } finally {
      setDeletingId(null);
    }
    await refreshItems();
  };

  const handleSync = async (itemId: string) => {
    setSyncingId(itemId);
    try {
      const previews = await api.preview([itemId]);
      const preview = previews[0];
      if (preview.exceptions.length === 0) {
        const result = await api.execute(preview.preview_id);
        onToast({ message: `Sync complete: +${result.result.files_added} ~${result.result.files_modified} -${result.result.files_deleted} files`, type: 'success' });
      } else {
        const ok = confirm(`Sync paused: ${preview.exceptions.length} exception(s) found. Continue?`);
        if (ok) {
          const result = await api.execute(preview.preview_id, true);
          onToast({ message: `Sync complete (forced): +${result.result.files_added} ~${result.result.files_modified} -${result.result.files_deleted} files`, type: 'success' });
        } else {
          await api.cancel(preview.preview_id);
          onToast({ message: 'Sync cancelled', type: 'error' });
        }
      }
    } catch (e) {
      onToast({ message: e instanceof Error ? e.message : 'Sync failed', type: 'error' });
    } finally {
      setSyncingId(null);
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
          <span className={`item-type-badge item-type-${item.item_type}`}>
            {item.item_type === 'release' ? '📦 Release' : '📂 Source'}
          </span>
          <span style={{ flex: 1 }}>{item.source_url}</span>
          <span style={{ color: 'var(--text-secondary)', fontSize: '0.8em' }}>
            {item.last_synced_at ? new Date(item.last_synced_at).toLocaleString() : 'Never'}
          </span>
          <button className="btn btn-primary" disabled={syncingId === item.id} onClick={(e) => { e.stopPropagation(); handleSync(item.id); }}>
            {syncingId === item.id ? 'Syncing...' : 'Sync'}
          </button>
          <button className="btn" disabled={deletingId === item.id} onClick={(e) => { e.stopPropagation(); handleDelete(item.id); }}>
            {deletingId === item.id ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      ))}
    </div>
  );
}
