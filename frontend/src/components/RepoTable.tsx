import type { RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { RepoRow } from './RepoRow';
import { TableContainer, Table, TableHead, TableBody, TableRow, TableCell, TableSortLabel, Box, Typography, Checkbox, Select, MenuItem, FormControl, InputLabel } from '@mui/material';

type SortColumn = 'name' | 'dock' | 'status' | 'size';
type SizeRangeFilter = 'all' | 'lt1gb' | '1to10gb' | 'gt10gb';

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
  selectedRepoIds: string[];
  onSelectRepo: (repoId: string) => void;
  onSelectAllRepos: () => void;
  sizeRangeFilter: SizeRangeFilter;
  onSizeRangeChange: (filter: SizeRangeFilter) => void;
}

const columns: { key: SortColumn; labelKey: 'repo' | 'dock' | 'syncStatus' | 'size'; width: string }[] = [
  { key: 'name', labelKey: 'repo', width: '28%' },
  { key: 'dock', labelKey: 'dock', width: '18%' },
  { key: 'status', labelKey: 'syncStatus', width: '16%' },
  { key: 'size', labelKey: 'size', width: '12%' },
];

export function RepoTable({ repos, sortBy, sortOrder, onSort, onOpenDrawer, onAction, getHasActiveTasks, getIsPaused, onDragStart, onDragEnd, selectedRepoIds, onSelectRepo, onSelectAllRepos, sizeRangeFilter, onSizeRangeChange }: RepoTableProps) {
  const { t } = useConfig();
  const allSelected = repos.length > 0 && selectedRepoIds.length === repos.length;
  const someSelected = selectedRepoIds.length > 0 && selectedRepoIds.length < repos.length;

  return (
    <Box>
      <Box sx={{ p: 1, display: 'flex', gap: 2, alignItems: 'center' }}>
        <FormControl size="small" sx={{ minWidth: 160 }}>
          <InputLabel>{t('filterSizeRange')}</InputLabel>
          <Select
            value={sizeRangeFilter}
            label={t('filterSizeRange')}
            onChange={(e) => onSizeRangeChange(e.target.value as SizeRangeFilter)}
          >
            <MenuItem value="all">{t('filterAllSizes')}</MenuItem>
            <MenuItem value="lt1gb">{t('filterLessThan1GB')}</MenuItem>
            <MenuItem value="1to10gb">{t('filter1To10GB')}</MenuItem>
            <MenuItem value="gt10gb">{t('filterGreaterThan10GB')}</MenuItem>
          </Select>
        </FormControl>
      </Box>
      <TableContainer>
        <Table>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox">
                <Checkbox
                  indeterminate={someSelected}
                  checked={allSelected}
                  onChange={onSelectAllRepos}
                />
              </TableCell>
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
                <TableCell colSpan={6}>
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
                  isSelected={selectedRepoIds.includes(repo.id)}
                  onSelectRepo={onSelectRepo}
                  draggable={!!onDragStart}
                  onDragStart={onDragStart?.(repo.id)}
                  onDragEnd={onDragEnd}
                />
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
