import type { RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { RepoRow } from './RepoRow';

type SortColumn = 'name' | 'dock' | 'status' | 'size';

interface RepoTableProps {
  repos: RepositoryListItem[];
  sortBy: SortColumn;
  sortOrder: 'asc' | 'desc';
  onSort: (column: SortColumn) => void;
  onOpenDrawer: (repoId: string) => void;
  onAction: (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => void;
  getHasActiveTasks: (repoId: string) => boolean;
  getIsPaused: (repoId: string) => boolean;
  onDragStart?: (repoId: string) => (e: React.DragEvent<HTMLTableRowElement>) => void;
  onDragEnd?: () => void;
}

const columns: { key: SortColumn; labelKey: 'repo' | 'dock' | 'syncStatus' | 'size'; width: string }[] = [
  { key: 'name', labelKey: 'repo', width: '30%' },
  { key: 'dock', labelKey: 'dock', width: '14%' },
  { key: 'status', labelKey: 'syncStatus', width: '16%' },
  { key: 'size', labelKey: 'size', width: '14%' },
];

export function RepoTable({ repos, sortBy, sortOrder, onSort, onOpenDrawer, onAction, getHasActiveTasks, getIsPaused, onDragStart, onDragEnd }: RepoTableProps) {
  const { t } = useConfig();

  return (
    <div className="repo-table-wrapper">
      <table className="repo-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                tabIndex={0}
                onClick={() => onSort(col.key)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSort(col.key); } }}
                className={"sort-header" + (sortBy === col.key ? " sorted" : "")}
                style={{ width: col.width }}
              >
                <span>{t(col.labelKey)}</span>
                <span className="sort-indicator">{sortBy === col.key ? (sortOrder === 'asc' ? '▲' : '▼') : '▲▼'}</span>
              </th>
            ))}
            <th className="sort-header" style={{ width: '26%' }}>
              {t('actions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {repos.length === 0 ? (
            <tr>
              <td colSpan={5} style={{ textAlign: 'center', padding: '2rem' }}>
                <div className="empty-state">
                  <div className="empty-state-title">{t('noRepos')}</div>
                  <div className="empty-state-hint">{t('noReposHint')}</div>
                </div>
              </td>
            </tr>
          ) : (
            repos.map((repo) => (
              <RepoRow
                key={repo.id}
                repo={repo}
                onOpenDrawer={onOpenDrawer}
                onAction={onAction}
                hasActiveTasks={getHasActiveTasks(repo.id)}
                isPaused={getIsPaused(repo.id)}
                draggable={!!onDragStart}
                onDragStart={onDragStart?.(repo.id)}
                onDragEnd={onDragEnd}
              />
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
