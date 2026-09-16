import { useConfig } from '../context/ConfigContext';
import type { DockListItem } from '../domain';

interface RepoToolbarProps {
  docks: DockListItem[];
  selectedDock: string | null;
  searchQuery: string;
  onDockChange: (dockId: string | null) => void;
  onSearchChange: (query: string) => void;
  onAddRepo: () => void;
}

export function RepoToolbar({ docks, selectedDock, searchQuery, onDockChange, onSearchChange, onAddRepo }: RepoToolbarProps) {
  const { t } = useConfig();
  return (
    <div className="repo-toolbar">
      <div className="search-bar" style={{ maxWidth: 'none', flex: 1 }}>
        <svg className="search-icon" width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M7 2a5 5 0 100 10A5 5 0 007 2zM1 7a6 6 0 1110.5 4L15 14.5l-.5.5-3.5-3.5A6 6 0 011 7z" fill="currentColor" />
        </svg>
        <input
          type="text"
          className="search-input"
          placeholder={t('searchRepos')}
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          style={{ height: '36px' }}
        />
      </div>
      <select
        value={selectedDock ?? ''}
        onChange={(e) => onDockChange(e.target.value || null)}
        className="select"
        style={{ width: 'auto', minWidth: '140px', height: '36px' }}
      >
        <option value="">{t('allDocks')}</option>
        {docks.map((d) => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </select>
      <button onClick={onAddRepo} className="btn btn-primary" style={{ height: '36px' }}>
        {t('addRepo')}
      </button>
    </div>
  );
}