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
    <div className="flex items-center gap-2 mb-4">
      <input
        type="text"
        placeholder={t('searchRepos')}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        className="flex-1 px-3 py-2 border rounded dark:bg-gray-800 dark:border-gray-600"
      />
      <select
        value={selectedDock ?? ''}
        onChange={(e) => onDockChange(e.target.value || null)}
        className="px-3 py-2 border rounded dark:bg-gray-800 dark:border-gray-600"
      >
        <option value="">{t('allDocks')}</option>
        {docks.map((d) => (
          <option key={d.id} value={d.id}>{d.name}</option>
        ))}
      </select>
      <button
        onClick={onAddRepo}
        className="px-4 py-2 bg-blue-600 text-white rounded hover:bg-blue-700"
      >
        {t('addRepo')}
      </button>
    </div>
  );
}