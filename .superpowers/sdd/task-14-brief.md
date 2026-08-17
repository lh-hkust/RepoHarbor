# Task 14: React Frontend — Core UI Components

## Objective
Create 10 frontend files: theme.css, Sidebar.tsx, FolderTree.tsx, ItemList.tsx, DetailPanel.tsx, FolderPickerModal.tsx, AddSourcesModal.tsx, Toast.tsx, ProgressBar.tsx, App.tsx.

## Context
- Working directory: `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`
- Branch: `feature/20260817/core-sync-engine`
- Base commit: 49cd021
- Existing files consumed: `frontend/src/domain.ts`, `frontend/src/api.ts`, `frontend/src/context/ConfigContext.tsx`
- `frontend/src/main.tsx` has a placeholder inline App — DO NOT modify main.tsx (Task 15 handles that)
- Directories `frontend/src/components/` and `frontend/src/styles/` do NOT exist yet — create them

## Existing API methods (from api.ts)
- `api.createRoot(path: string)` → `POST /roots`
- `api.browse(path: string)` → `DirEntry[]`
- `api.createItems(urls: string[], root_id: string, folder_group: string)` → `SyncItem[]`
- `api.preview(itemIds: string[])` → `PreviewResponse[]`
- `api.execute(previewId: string, force?: boolean)` → `ExecuteResponse`
- `api.cancel(previewId: string)`
- `api.updateItem(id: string, patch: any)` → `SyncItem`
- `api.updateSettings(settings: any)`
- `api.moveItem(id: string, root_id: string, folder_group: string, move_files: boolean)`

## Existing useConfig() return
```typescript
{
  roots: RootDirectory[];
  groups: FolderGroup[];
  items: SyncItem[];
  settings: Settings | null;
  refresh: () => Promise<void>;
  refreshItems: (filter?: { status?: string }) => Promise<void>;
}
```

## Existing domain types
- `RootDirectory { id: string; path: string }`
- `SyncItem { id, source_url, repo_url, branch, source_path, item_type, mirror, proxy, exclude_patterns, last_status, last_synced_at, last_commit, created_at }`
- `Settings { default_proxy, cache_ttl_days, db_path, pause_timeout_hours, git_path, theme, llm_api_key, llm_model }`
- `DirEntry { name: string; is_dir: boolean }`
- `PreviewResponse { preview_id, commit, changes, exceptions }`

## Issues to fix during implementation

### Issue 1: refreshItems type mismatch
The plan's Sidebar.tsx calls:
```typescript
refreshItems(group ? { folder_group: group } : undefined);
```
But `refreshItems` only accepts `{ status?: string }`. 

**Fix**: Expand `refreshItems` in ConfigContext.tsx to accept `{ root_id?: string; folder_group?: string; status?: string }` and pass it through to `api.listItems()`. Also update the `ConfigState` interface accordingly.

### Issue 2: ItemList/DetailPanel state disconnect
The plan has:
- ItemList: local `const [selectedId, setSelectedId] = useState<string | null>(null)` — only for row highlighting
- App: `const [selectedItem, setSelectedItem] = useState<string | null>(null)` — passed to DetailPanel

But `<ItemList />` has no props, so clicking an item updates ItemList's local `selectedId` but NOT App's `selectedItem`. DetailPanel never receives the selected item.

**Fix**: Add an `onSelectItem` callback prop to ItemList. In App.tsx, pass `onSelectItem={setSelectedItem}` to ItemList. Keep the local `selectedId` for row highlighting (or use the prop directly).

### Issue 3: FolderTree uses raw fetch instead of api.moveItem
The plan's FolderTree.tsx onDrop handler uses raw `fetch()` instead of `api.moveItem()`.

**Fix**: Import `api` and use `api.moveItem(itemId, root.id, '', true)` instead of raw fetch.

## Code to write

### File 1: frontend/src/styles/theme.css
```css
:root {
  --bg-primary: #ffffff;
  --bg-secondary: #f5f5f5;
  --bg-tertiary: #e0e0e0;
  --text-primary: #1a1a1a;
  --text-secondary: #666666;
  --border-color: #d0d0d0;
  --accent: #0066cc;
  --danger: #cc3300;
  --success: #008800;
  --warning: #cc8800;
}

[data-theme="dark"] {
  --bg-primary: #1a1a2e;
  --bg-secondary: #16213e;
  --bg-tertiary: #0f3460;
  --text-primary: #e0e0e0;
  --text-secondary: #a0a0a0;
  --border-color: #2a2a4a;
  --accent: #4da6ff;
  --danger: #ff6b6b;
  --success: #51cf66;
  --warning: #ffd43b;
}

body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg-primary); color: var(--text-primary); }
.app { display: flex; height: 100vh; }
.sidebar { width: 260px; background: var(--bg-secondary); border-right: 1px solid var(--border-color); overflow-y: auto; }
.main { flex: 1; display: flex; flex-direction: column; }
.item-list { flex: 1; overflow-y: auto; padding: 16px; }
.detail-panel { border-top: 1px solid var(--border-color); padding: 16px; background: var(--bg-secondary); }
.item-row { display: flex; align-items: center; padding: 8px 12px; cursor: pointer; border-bottom: 1px solid var(--border-color); }
.item-row:hover { background: var(--bg-tertiary); }
.item-row.selected { background: var(--bg-tertiary); }
.tree-node { padding: 4px 8px; cursor: pointer; }
.tree-node:hover { background: var(--bg-tertiary); }
.tree-node.drag-over { background: var(--accent); color: white; }
.modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 1000; }
.modal { background: var(--bg-primary); padding: 24px; border-radius: 8px; min-width: 400px; max-width: 600px; max-height: 80vh; overflow-y: auto; }
.btn { padding: 6px 16px; border: 1px solid var(--border-color); border-radius: 4px; cursor: pointer; background: var(--bg-primary); color: var(--text-primary); }
.btn-primary { background: var(--accent); color: white; border-color: var(--accent); }
.btn-danger { background: var(--danger); color: white; }
.toast { position: fixed; bottom: 20px; right: 20px; padding: 12px 20px; border-radius: 4px; color: white; z-index: 2000; }
.toast.success { background: var(--success); }
.toast.error { background: var(--danger); }
.progress-bar { height: 4px; background: var(--bg-tertiary); border-radius: 2px; overflow: hidden; }
.progress-bar-fill { height: 100%; background: var(--accent); transition: width 0.3s; }
.status-icon { width: 16px; height: 16px; display: inline-block; border-radius: 50%; margin-right: 8px; }
.status-icon.success { background: var(--success); }
.status-icon.failed { background: var(--danger); }
.status-icon.pending { background: var(--warning); }
.status-icon.never { background: var(--bg-tertiary); }
```

### File 2: frontend/src/components/Sidebar.tsx
```tsx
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
          refreshItems(group ? { folder_group: group } : undefined);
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
```

### File 3: frontend/src/components/FolderTree.tsx
```tsx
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
```

### File 4: frontend/src/components/ItemList.tsx
```tsx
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
```

### File 5: frontend/src/components/DetailPanel.tsx
```tsx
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
```

### File 6: frontend/src/components/FolderPickerModal.tsx
```tsx
import { useState, useEffect } from 'react';
import { api } from '../api';
import { DirEntry } from '../domain';

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
  const [path, setPath] = useState('C:\\');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [valid, setValid] = useState(false);

  const loadDir = async (p: string) => {
    try {
      const e = await api.browse(p);
      setEntries(e.filter((x) => x.is_dir));
      setPath(p);
      setValid(true);
    } catch {
      setValid(false);
    }
  };

  useEffect(() => { loadDir(path); }, []);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Select Folder</h3>
        <input value={path} onChange={(e) => setPath(e.target.value)} style={{ width: '100%', marginBottom: '8px' }} />
        <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--border-color)' }}>
          {entries.map((e) => (
            <div key={e.name} className="tree-node" onClick={() => loadDir(path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + '/' + e.name)}>
              📁 {e.name}
            </div>
          ))}
        </div>
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!valid} onClick={() => onSelect(path)}>Select</button>
        </div>
      </div>
    </div>
  );
}
```

### File 7: frontend/src/components/AddSourcesModal.tsx
```tsx
import { useState } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';

export function AddSourcesModal({ onClose }: { onClose: () => void }) {
  const { roots, refreshItems } = useConfig();
  const [urls, setUrls] = useState('');
  const [rootId, setRootId] = useState('');
  const [folderGroup, setFolderGroup] = useState('');

  const handleAdd = async () => {
    const urlList = urls.split('\n').map((u) => u.trim()).filter((u) => u.startsWith('https://github.com/'));
    if (urlList.length === 0 || !rootId) return;
    await api.createItems(urlList, rootId, folderGroup);
    await refreshItems();
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Add Sources</h3>
        <textarea value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="https://github.com/user/repo" rows={5} style={{ width: '100%' }} />
        <select value={rootId} onChange={(e) => setRootId(e.target.value)}>
          <option value="">Select root...</option>
          {roots.map((r) => <option key={r.id} value={r.id}>{r.path}</option>)}
        </select>
        <input value={folderGroup} onChange={(e) => setFolderGroup(e.target.value)} placeholder="folder group" />
        <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={handleAdd}>Add</button>
        </div>
      </div>
    </div>
  );
}
```

### File 8: frontend/src/components/Toast.tsx
```tsx
import { useEffect, useState } from 'react';

export function Toast({ message, type, onDismiss }: { message: string; type: 'success' | 'error'; onDismiss: () => void }) {
  useEffect(() => { const t = setTimeout(onDismiss, 3000); return () => clearTimeout(t); }, []);
  return <div className={`toast ${type}`}>{message}</div>;
}
```

### File 9: frontend/src/components/ProgressBar.tsx
```tsx
export function ProgressBar({ progress }: { progress: number }) {
  return <div className="progress-bar"><div className="progress-bar-fill" style={{ width: `${progress}%` }} /></div>;
}
```

### File 10: frontend/src/App.tsx
```tsx
import { useState, useEffect } from 'react';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { ItemList } from './components/ItemList';
import { DetailPanel } from './components/DetailPanel';
import { AddSourcesModal } from './components/AddSourcesModal';
import { Toast } from './components/Toast';
import { api } from './api';
import './styles/theme.css';

function AppInner() {
  const { settings } = useConfig();
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const theme = settings?.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  }, [settings?.theme]);

  const toggleTheme = async () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    await api.updateSettings({ theme: next });
  };

  return (
    <div className="app">
      <Sidebar />
      <div className="main">
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px' }}>
          <button className="btn btn-primary" onClick={() => setShowAdd(true)}>+ Add Sources</button>
          <button className="btn" onClick={toggleTheme}>Toggle Theme</button>
        </div>
        <ItemList onSelectItem={setSelectedItem} />
        <DetailPanel itemId={selectedItem} />
      </div>
      {showAdd && <AddSourcesModal onClose={() => setShowAdd(false)} />}
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
```

## Additional modification: ConfigContext.tsx
Update `refreshItems` signature to accept `folder_group`:
```typescript
// In ConfigState interface:
refreshItems: (filter?: { root_id?: string; folder_group?: string; status?: string }) => Promise<void>;

// In implementation:
const refreshItems = async (filter?: { root_id?: string; folder_group?: string; status?: string }) => {
  const items = await api.listItems(filter);
  setItems(items);
};
```

## Verification
1. Run: `cd frontend && npx tsc --noEmit` — expect no errors
2. Run: `cargo test` — expect 46/46 tests pass (no Rust changes)
3. Commit: `git add frontend/src/components/ frontend/src/styles/ frontend/src/App.tsx frontend/src/context/ConfigContext.tsx && git commit -m "feat: implement core React UI components"`

## Rules
- NO comments in code unless absolutely necessary
- Follow the code exactly as given above, with the 3 fixes applied
- Create directories if they don't exist
- DO NOT modify main.tsx
