import { useConfig } from '../context/ConfigContext';
import { useState } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';

export function SyncItemPanel({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { syncItems, selectedSyncItem, setSelectedSyncItem, syncTasks } = useConfig();
  const [syncing, setSyncing] = useState(false);

  const handleSync = async (item: SyncItem) => {
    setSyncing(true);
    try {
      if (item.item_type === 'release') {
        await api.syncReleases(item.id);
      } else {
        const previews = await api.preview([item.id]);
        if (previews.length > 0 && previews[0].exceptions.length === 0) {
          await api.execute(previews[0].preview_id);
        } else if (previews.length > 0) {
          onToast({ message: 'Sync paused: exceptions detected', type: 'error' });
        }
      }
      onToast({ message: 'Sync completed', type: 'success' });
    } catch (e) {
      onToast({ message: `Sync failed: ${e instanceof Error ? e.message : e}`, type: 'error' });
    }
    setSyncing(false);
  };

  return (
    <div className="sync-item-panel">
      <div className="column-header">
        <span>同步项</span>
      </div>
      <div className="sync-items">
        {syncItems.map(item => (
          <div key={item.id} className={`sync-item-card ${selectedSyncItem === item.id ? 'selected' : ''}`}
               onClick={() => setSelectedSyncItem(item.id)}>
            <div className="sync-item-header">
              <span className={`item-type-badge item-type-${item.item_type}`}>
                {item.item_type === 'release' ? '📦 Releases' : '📂 Source'}
              </span>
              <button className="btn btn-primary btn-sm" disabled={syncing} onClick={(e) => { e.stopPropagation(); handleSync(item); }}>
                {syncing ? 'Syncing...' : 'Sync Now'}
              </button>
            </div>
            <div className="sync-item-details">
              {item.item_type === 'repo' && (
                <>
                  <div>Branch: {item.branch}</div>
                  <div>Mirror: {item.mirror ? 'Yes' : 'No'}</div>
                </>
              )}
              <div>Status: {item.last_status || 'Not synced'}</div>
              {item.last_synced_at && <div>Last: {new Date(item.last_synced_at).toLocaleString()}</div>}
            </div>
          </div>
        ))}
        {syncItems.length === 0 && (
          <div className="empty-state">No sync items for this repository</div>
        )}
      </div>
      {selectedSyncItem && syncTasks.length > 0 && (
        <div className="task-history">
          <h4>Recent Tasks</h4>
          {syncTasks.map(task => (
            <div key={task.id} className={`task-item task-${task.status}`}>
              <span>{task.status === 'success' ? '✅' : task.status === 'failed' ? '❌' : '⏳'}</span>
              <span>{new Date(task.started_at).toLocaleString()}</span>
              {task.files_added > 0 && <span>+{task.files_added}</span>}
              {task.files_modified > 0 && <span>~{task.files_modified}</span>}
              {task.files_deleted > 0 && <span>-{task.files_deleted}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
