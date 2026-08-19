import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { Destination, ReleaseFilter } from '../domain';
import { ReleaseFilterModal } from './ReleaseFilterModal';

type ToastFn = (t: { message: string; type: 'success' | 'error' }) => void;

export function DetailPanel({ itemId, onToast }: { itemId: string | null; onToast: ToastFn }) {
  const { items, roots, refreshItems } = useConfig();
  const item = items.find((i) => i.id === itemId);

  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [showReleaseFilter, setShowReleaseFilter] = useState(false);
  const [proxy, setProxy] = useState('');
  const [excludes, setExcludes] = useState('');
  const [newDestRoot, setNewDestRoot] = useState('');
  const [newDestFolder, setNewDestFolder] = useState('');
  const [newDestName, setNewDestName] = useState('');
  const [newDestMode, setNewDestMode] = useState('copy');
  const [syncingReleases, setSyncingReleases] = useState(false);

  useEffect(() => {
    if (itemId) {
      api.listDestinations(itemId).then(setDestinations).catch(() => {});
    } else {
      setDestinations([]);
    }
  }, [itemId]);

  useEffect(() => {
    if (item) {
      setProxy(item.proxy ?? '');
      setExcludes(item.exclude_patterns.join(', '));
    }
  }, [item?.id]);

  if (!item) return <div className="detail-panel">Select an item</div>;

  const isRelease = item.item_type === 'release';

  const toggleMirror = async () => {
    try {
      await api.updateItem(item.id, { mirror: !item.mirror });
      await refreshItems();
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const saveProxy = async () => {
    try {
      await api.updateItem(item.id, { proxy: proxy || null });
      await refreshItems();
      onToast({ message: 'Proxy saved', type: 'success' });
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const saveExcludes = async () => {
    try {
      const patterns = excludes.split(',').map(s => s.trim()).filter(Boolean);
      await api.updateItem(item.id, { exclude_patterns: patterns });
      await refreshItems();
      onToast({ message: 'Exclude patterns saved', type: 'success' });
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const saveReleaseFilter = async (filter: ReleaseFilter | null) => {
    try {
      await api.updateItem(item.id, { release_filter: filter });
      await refreshItems();
      onToast({ message: 'Release filter saved', type: 'success' });
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
    setShowReleaseFilter(false);
  };

  const addDestination = async () => {
    if (!newDestRoot || !newDestName) {
      onToast({ message: 'Root and name are required', type: 'error' });
      return;
    }
    try {
      await api.createDestination(item.id, {
        root_id: newDestRoot, folder_group: newDestFolder,
        destination_name: newDestName, mode: newDestMode,
      });
      const dests = await api.listDestinations(item.id);
      setDestinations(dests);
      setNewDestRoot(''); setNewDestFolder(''); setNewDestName(''); setNewDestMode('copy');
      onToast({ message: 'Destination added', type: 'success' });
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const deleteDestination = async (destId: string) => {
    try {
      await api.deleteDestination(item.id, destId);
      const dests = await api.listDestinations(item.id);
      setDestinations(dests);
      onToast({ message: 'Destination removed', type: 'success' });
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const syncItem = async () => {
    try {
      const previews = await api.preview([item.id]);
      if (previews.length === 0) return;
      const preview = previews[0];
      const execRes = await api.execute(preview.preview_id, true);
      onToast({
        message: `Synced: +${execRes.result.files_added} ~${execRes.result.files_modified} -${execRes.result.files_deleted}`,
        type: 'success',
      });
      await refreshItems();
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    }
  };

  const syncReleases = async () => {
    setSyncingReleases(true);
    try {
      const result = await api.syncReleases(item.id);
      onToast({
        message: `Releases synced: +${result.result.files_added} ~${result.result.files_modified} -${result.result.files_deleted}`,
        type: 'success',
      });
      await refreshItems();
    } catch (e: any) {
      onToast({ message: e.message, type: 'error' });
    } finally {
      setSyncingReleases(false);
    }
  };

  return (
    <div className="detail-panel">
      <h3>{item.source_url}</h3>
      <div className="detail-row"><span>Branch:</span> {item.branch || 'default'}</div>
      <div className="detail-row"><span>Type:</span> {item.item_type}</div>
      <div className="detail-row"><span>Status:</span> {item.last_status ?? 'not synced'}</div>
      <div className="detail-row"><span>Commit:</span> {item.last_commit ?? 'none'}</div>

      {!isRelease && (
        <div className="detail-section">
          <label className="checkbox-label">
            <input type="checkbox" checked={item.mirror} onChange={toggleMirror} /> Mirror mode
          </label>
        </div>
      )}

      <div className="detail-section">
        <label className="detail-label">Proxy</label>
        <div className="input-row">
          <input type="text" value={proxy} onChange={e => setProxy(e.target.value)} placeholder="e.g. http://proxy:8080" className="text-input" />
          <button className="btn btn-small" onClick={saveProxy}>Save</button>
        </div>
      </div>

      <div className="detail-section">
        <label className="detail-label">Exclude Patterns (comma-separated globs)</label>
        <div className="input-row">
          <input type="text" value={excludes} onChange={e => setExcludes(e.target.value)} placeholder="e.g. *.tmp, docs/*" className="text-input" />
          <button className="btn btn-small" onClick={saveExcludes}>Save</button>
        </div>
      </div>

      {isRelease && (
        <div className="detail-section">
          <button className="btn" onClick={() => setShowReleaseFilter(true)}>Release Filter</button>
          {item.release_filter && (
            <span className="filter-summary">
              {item.release_filter.platforms.length > 0 && `Platforms: ${item.release_filter.platforms.join(', ')}`}
              {item.release_filter.formats.length > 0 && ` | Formats: ${item.release_filter.formats.join(', ')}`}
              {` | Keep: ${item.release_filter.keep_versions}`}
            </span>
          )}
        </div>
      )}

      <div className="detail-section">
        <h4>Destinations</h4>
        <div className="dest-list">
          {destinations.map(d => {
            const rootPath = roots.find(r => r.id === d.root_id)?.path ?? d.root_id;
            const fullPath = [rootPath, d.folder_group, d.destination_name].filter(Boolean).join('/');
            return (
            <div key={d.id} className="dest-row">
              <span className={`dest-mode dest-mode-${d.mode}`}>{d.mode}</span>
              <span className="dest-path">{fullPath}</span>
              {d.mode !== 'direct' && (
                <button className="btn btn-small btn-danger" onClick={() => deleteDestination(d.id)}>Delete</button>
              )}
            </div>
            );
          })}
        </div>
        <div className="dest-add-form">
          <select value={newDestRoot} onChange={e => setNewDestRoot(e.target.value)} className="select-input">
            <option value="">Select root...</option>
            {roots.map(r => <option key={r.id} value={r.id}>{r.path}</option>)}
          </select>
          <input type="text" value={newDestFolder} onChange={e => setNewDestFolder(e.target.value)} placeholder="folder group" className="text-input" />
          <input type="text" value={newDestName} onChange={e => setNewDestName(e.target.value)} placeholder="destination name" className="text-input" />
          <select value={newDestMode} onChange={e => setNewDestMode(e.target.value)} className="select-input">
            <option value="copy">copy</option>
            <option value="symlink">symlink</option>
          </select>
          <button className="btn btn-small btn-primary" onClick={addDestination}>Add</button>
        </div>
      </div>

      <div className="detail-section">
        {isRelease ? (
          <button className="btn btn-primary" disabled={syncingReleases} onClick={syncReleases}>
            {syncingReleases ? 'Syncing Releases...' : 'Sync Now'}
          </button>
        ) : (
          <button className="btn btn-primary" onClick={syncItem}>Sync Now</button>
        )}
      </div>

      {showReleaseFilter && (
        <ReleaseFilterModal
          filter={item.release_filter}
          onSave={saveReleaseFilter}
          onCancel={() => setShowReleaseFilter(false)}
        />
      )}
    </div>
  );
}
