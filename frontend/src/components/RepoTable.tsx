import type { RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { RepoRow } from './RepoRow';
import { TableContainer, Table, TableHead, TableBody, TableRow, TableCell, TableSortLabel, Box, Typography } from '@mui/material';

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
  { key: 'name', labelKey: 'repo', width: '28%' },
  { key: 'dock', labelKey: 'dock', width: '18%' },
  { key: 'status', labelKey: 'syncStatus', width: '16%' },
  { key: 'size', labelKey: 'size', width: '12%' },
];

export function RepoTable({ repos, sortBy, sortOrder, onSort, onOpenDrawer, onAction, getHasActiveTasks, getIsPaused, onDragStart, onDragEnd }: RepoTableProps) {
  const { t } = useConfig();

  return (
    <TableContainer>
      <Table>
        <TableHead>
          <TableRow>
            {columns.map((col) => (
              <TableCell key={col.key} sx={{ width: col.width }}>
                <TableSortLabel
                  active={sortBy === col.key}
                  direction={sortBy === col.key ? sortOrder : 'asc'}
                  onClick={() => onSort(col.key)}
                >
                  {t(col.labelKey)}
                </TableSortLabel>
              </TableCell>
            ))}
            <TableCell sx={{ width: '26%' }}>{t('actions')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {repos.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5}>
                <Box sx={{ textAlign: 'center', py: 4 }}>
                  <Typography variant="body1">{t('noRepos')}</Typography>
                  <Typography variant="body2" color="text.secondary">{t('noReposHint')}</Typography>
                </Box>
              </TableCell>
            </TableRow>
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
        </TableBody>
      </Table>
    </TableContainer>
  );
}
