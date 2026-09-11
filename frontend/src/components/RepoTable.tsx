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

const columns: { key: SortColumn; labelKey: 'repo' | 'dock' | 'syncStatus' | 'size' }[] = [
  { key: 'name', labelKey: 'repo' },
  { key: 'dock', labelKey: 'dock' },
  { key: 'status', labelKey: 'syncStatus' },
  { key: 'size', labelKey: 'size' },
];

export function RepoTable({ repos, sortBy, sortOrder, onSort, onOpenDrawer, onAction, getHasActiveTasks, getIsPaused, onDragStart, onDragEnd }: RepoTableProps) {
  const { t } = useConfig();

  return (
    <table className="repo-table">
      <thead>
        <tr>
          {columns.map((col) => (
            <th
              key={col.key}
              onClick={() => onSort(col.key)}
              style={{ cursor: 'pointer', position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-secondary, white)' }}
            >
              {t(col.labelKey)}
              {sortBy === col.key && (sortOrder === 'asc' ? ' ▲' : ' ▼')}
            </th>
          ))}
          <th style={{ position: 'sticky', top: 0, zIndex: 10, background: 'var(--bg-secondary, white)' }}>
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
  );
}