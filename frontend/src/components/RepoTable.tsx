import type { RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { RepoRow } from './RepoRow';
import { EmptyState } from './shared';
import FolderOffOutlined from '@mui/icons-material/FolderOffOutlined';
import { TableContainer, Table, TableHead, TableBody, TableRow, TableCell, TableSortLabel, Box, Checkbox, Select, MenuItem, FormControl, InputLabel, Button } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';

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
selectedRepoIds: string[];
  onSelectRepo: (repoId: string) => void;
  onSelectAllRepos: () => void;
  sizeRangeFilter: SizeRangeFilter;
  onSizeRangeChange: (filter: SizeRangeFilter) => void;
  draggable?: boolean;
  onAddRepo?: () => void;
}

const columns: { key: SortColumn; labelKey: 'repo' | 'dock' | 'syncStatus' | 'size'; width: string; maxWidth: number }[] = [
  { key: 'name', labelKey: 'repo', width: '28%', maxWidth: 300 },
  { key: 'dock', labelKey: 'dock', width: '16%', maxWidth: 200 },
  { key: 'status', labelKey: 'syncStatus', width: '14%', maxWidth: 180 },
  { key: 'size', labelKey: 'size', width: '14%', maxWidth: 150 },
];

export function RepoTable({ repos, sortBy, sortOrder, onSort, onOpenDrawer, onAction, getHasActiveTasks, getIsPaused, selectedRepoIds, onSelectRepo, onSelectAllRepos, sizeRangeFilter, onSizeRangeChange, draggable, onAddRepo }: RepoTableProps) {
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
              {draggable && <TableCell padding="none" sx={{ width: 40 }} />}
              <TableCell padding="checkbox">
                <Checkbox
                  indeterminate={someSelected}
                  checked={allSelected}
                  onChange={onSelectAllRepos}
                />
              </TableCell>
              {columns.map((col) => (
                <TableCell key={col.key} sx={{ width: col.width, maxWidth: col.maxWidth }}>
                  <TableSortLabel
                    active={sortBy === col.key}
                    direction={sortBy === col.key ? sortOrder : 'asc'}
                    onClick={() => onSort(col.key)}
                  >
                    {t(col.labelKey)}
                  </TableSortLabel>
                </TableCell>
              ))}
              <TableCell sx={{ width: '20%', maxWidth: 250 }}>{t('actions')}</TableCell>
            </TableRow>
</TableHead>
          <TableBody>
            {repos.length === 0 ? (
              <TableRow>
                <TableCell colSpan={draggable ? 7 : 6}>
                  <EmptyState
                    illustration={<FolderOffOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
                    title={t('noRepos')}
                    description={t('noReposHint')}
                    action={<Button variant="contained" {...(onAddRepo ? { onClick: onAddRepo } : { component: RouterLink, to: '/repositories' })}>{t('addRepo')}</Button>}
                  />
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
                  draggable={draggable}
                />
              ))
            )}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  );
}
