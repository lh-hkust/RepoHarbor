import type { PlatformAccount, PlatformAccountListStatus, RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import type { AccountRepoFilterSelection } from '../hooks/useAccountRepoFilter';
import { getAccountErrorMessageKey, getAccountErrorRetrySeconds } from '../utils/accountErrors';
import type { TranslateFn } from '../utils/errorMapping';
import { pageSlice, pageCount, ACCOUNT_REPO_VIEW_PAGE_SIZE } from '../utils/accountRepoImport';
import { formatDateTime } from '../utils/formatDateTime';
import { RepoRow } from './RepoRow';
import { EmptyState, FilterSelect } from './shared';
import FolderOffOutlined from '@mui/icons-material/FolderOffOutlined';
import SearchOffOutlined from '@mui/icons-material/SearchOffOutlined';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  MenuItem,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TablePagination,
  TableRow,
  TableSortLabel,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import CancelOutlined from '@mui/icons-material/CancelOutlined';

type SortColumn = 'name' | 'dock' | 'status' | 'size' | 'created_at';
type SizeRangeFilter = 'all' | 'lt1gb' | '1to10gb' | 'gt10gb';

/**
 * The page size the repository table uses by default, matching the import
 * dialog (`ACCOUNT_REPO_VIEW_PAGE_SIZE`). The URL may override it.
 */
export const DEFAULT_REPO_PAGE_SIZE = ACCOUNT_REPO_VIEW_PAGE_SIZE;

/**
 * The account filter above the table (T5): the account, the list of it, and
 * what the page knows about that list. The table shows it and reports the
 * choices back; it makes no request of its own.
 */
export interface RepoTableAccountFilter {
  /** The accounts that can be chosen, in the order the server lists them. */
  accounts: PlatformAccount[];
  /** True while the accounts are read. */
  accountsLoading: boolean;
  /** The error of the last failed read of the accounts. While it is set the row asks for a retry instead of showing the account. */
  accountsLoadFailure: { error: unknown } | null;
  /** Reads the accounts again. */
  onReloadAccounts: () => void;
  /** The account and the list chosen, or null for every account. */
  selection: AccountRepoFilterSelection | null;
  /** Chooses an account and a list, or clears the filter with null. */
  onSelectionChange: (selection: AccountRepoFilterSelection | null) => void;
  /** What the server saved about the chosen list; null when that list was never fetched. */
  listStatus: PlatformAccountListStatus | null;
  /** True while the repositories of the chosen list are read. */
  reposLoading: boolean;
  /**
   * The error of the last failed read of the chosen list's repositories.
   * `previous` tells whether the result of an earlier read is still in use.
   */
  reposFailure: { error: unknown; previous: boolean } | null;
  /** Reads the repositories of the chosen list again. */
  onRetryRepos: () => void;
  /** True when the chosen list is longer than the part of it the server keeps. */
  listTruncated: boolean;
  /** True while the chosen list is fetched from the platform. */
  syncing: boolean;
  /** The error of the last failed fetch of the chosen list. */
  syncFailure: { error: unknown } | null;
  /** Fetches the chosen list from the platform now. */
  onSync: () => void;
}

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
  /**
   * Toggled by the header checkbox. Receives the ids of the rows on the
   * current page and whether they should be added to the selection (true)
   * or removed from it (false). When the table is not paginated the caller
   * passes every visible id.
   */
  onSelectAllRepos: (pageRepoIds: string[], select: boolean) => void;
  sizeRangeFilter: SizeRangeFilter;
  onSizeRangeChange: (filter: SizeRangeFilter) => void;
  draggable?: boolean;
  onAddRepo?: () => void;
  /**
   * The account filter row above the table. Without it the table has no
   * such row, as on the dock page.
   */
  accountFilter?: RepoTableAccountFilter;
  /**
   * CT4: the fleet filter chip of the filter row (design §5.7). Provided
   * while a fleet filters the page; the chip's × clears the filter. The
   * name comes from the host (it owns the selection and the URL).
   */
  collectionFilter?: {
    collectionName: string;
    onClear: () => void;
  };
  /**
   * Why the table has no rows, when the page can tell: `'filtered'` when the
   * filters of the page leave no repository. The empty state then names that
   * cause and offers to clear the filters. Without it the table shows its
   * own "no repositories" state, as it always did.
   */
  emptyReason?: 'filtered';
  /** Clears every filter of the page; the `'filtered'` empty state offers it as its action. */
  onClearFilters?: () => void;
  /** Zero-based index of the page the table shows. When omitted the table shows every row. */
  page?: number;
  /** Rows shown on one page. Defaults to {@link DEFAULT_REPO_PAGE_SIZE} when `page` is given. */
  pageSize?: number;
  /** Called when the user moves to another page. */
  onPageChange?: (page: number) => void;
  /** Called when the user changes the page size. */
  onPageSizeChange?: (pageSize: number) => void;
}

const columns: { key: SortColumn; labelKey: 'repo' | 'dock' | 'syncStatus' | 'size' | 'addedAt'; width: string; maxWidth: number }[] = [
  { key: 'name', labelKey: 'repo', width: '28%', maxWidth: 300 },
  { key: 'dock', labelKey: 'dock', width: '16%', maxWidth: 200 },
  { key: 'status', labelKey: 'syncStatus', width: '14%', maxWidth: 180 },
  { key: 'size', labelKey: 'size', width: '14%', maxWidth: 150 },
  { key: 'created_at', labelKey: 'addedAt', width: '14%', maxWidth: 180 },
];

/** Where the settings page keeps the accounts: the sync tab. */
const ACCOUNTS_ROUTE = '/settings/sync';

/**
 * Copy for a failed account request, taken from the shared mapping so the
 * table never inspects error codes itself. The translation decides whether
 * it carries a wait: only a `{seconds}` in the translated text is replaced,
 * whichever key produced it.
 */
function accountErrorText(t: TranslateFn, error: unknown): string {
  const text = t(getAccountErrorMessageKey(error));
  if (!text.includes('{seconds}')) return text;
  const seconds = getAccountErrorRetrySeconds(error);
  return seconds === undefined ? text : text.replace('{seconds}', () => String(seconds));
}

/** The name an account goes by in the list: its login, with the display name in front when it has another one. */
function accountLabel(account: Pick<PlatformAccount, 'login' | 'display_name'>): string {
  const name = account.display_name?.trim();
  return name && name !== account.login ? `${name} (${account.login})` : account.login;
}

/** A timestamp from the server in the reader's local format; the raw value when it is no date. */
function localTime(value: string): string {
  const formatted = formatDateTime(value);
  return formatted === '—' ? value : formatted;
}

/** The line the status of the chosen list takes under the controls of the row. */
const statusLine = { flexBasis: '100%', display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', minWidth: 0 } as const;

/** A progress mark with its text, for the work the page is waiting on. */
function Progress({ label }: { label: string }) {
  return (
    <>
      <CircularProgress size={16} />
      <Typography variant="body2" color="text.secondary">{label}</Typography>
    </>
  );
}

/**
 * The server's own wording of a failure, under its copy — the way a toast
 * shows it. For a request the platform only declined to queue there is no
 * copy of its own, so this is where its reason can be read.
 */
function FailureDetail({ error }: { error: unknown }) {
  const { t } = useConfig();
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (text.trim() === '') return null;
  return (
    <Typography variant="caption" component="div">
      {t('errorDetailSuffix').replace('{detail}', () => text)}
    </Typography>
  );
}

function AccountFilterStatus({ filter }: { filter: RepoTableAccountFilter }) {
  const { t } = useConfig();

  if (filter.accountsLoadFailure !== null) {
    return (
      <Box sx={statusLine}>
        <Alert
          severity="error"
          sx={{ flex: '1 1 auto' }}
          action={<Button color="inherit" size="small" onClick={filter.onReloadAccounts}>{t('retry')}</Button>}
        >
          <Typography variant="body2" sx={{ display: 'block' }}>{t('repoAccountFilterAccountsLoadFailed')}</Typography>
          <FailureDetail error={filter.accountsLoadFailure.error} />
        </Alert>
      </Box>
    );
  }
  if (filter.accountsLoading) {
    return <Box sx={statusLine}><Progress label={t('loading')} /></Box>;
  }
  if (filter.accounts.length === 0) {
    // Nothing can be chosen until an account exists: say where one is added.
    return (
      <Box sx={statusLine}>
        <Typography variant="body2" color="text.secondary">{t('repoAccountFilterNoAccounts')}</Typography>
        <Button size="small" variant="outlined" component={RouterLink} to={ACCOUNTS_ROUTE}>
          {t('repoAccountFilterAddAccount')}
        </Button>
      </Box>
    );
  }
  if (filter.selection === null) return null;

  const listStatus = filter.listStatus;
  return (
    <>
      {filter.syncFailure !== null && (
        <Box sx={statusLine}>
          <Alert severity="error" sx={{ flex: '1 1 auto' }}>
            <Typography variant="body2" sx={{ display: 'block' }}>
              {accountErrorText(t, filter.syncFailure.error)}
            </Typography>
            <FailureDetail error={filter.syncFailure.error} />
          </Alert>
        </Box>
      )}
      {filter.reposFailure !== null && (
        <Box sx={statusLine}>
          <Alert
            severity="warning"
            sx={{ flex: '1 1 auto' }}
            action={<Button color="inherit" size="small" onClick={filter.onRetryRepos}>{t('retry')}</Button>}
          >
            <Typography variant="body2" sx={{ display: 'block' }}>
              {t('repoAccountFilterReposLoadFailed')}{' '}
              {filter.reposFailure.previous
                ? t('repoAccountFilterReposLoadFailedStale')
                : t('repoAccountFilterReposLoadFailedNone')}
            </Typography>
          </Alert>
        </Box>
      )}
      <Box sx={statusLine}>
        <Typography variant="body2" color="text.secondary">
          {listStatus === null
            ? t('repoAccountFilterNeverSynced')
            : t('repoAccountFilterSyncedAt').replace('{time}', () => localTime(listStatus.synced_at))}
        </Typography>
        <Button
          size="small"
          onClick={filter.onSync}
          disabled={filter.syncing}
          aria-busy={filter.syncing}
          startIcon={filter.syncing ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {t('repoAccountFilterSyncNow')}
        </Button>
        {filter.syncing && (
          <Typography variant="body2" color="text.secondary">{t('repoAccountFilterSyncing')}</Typography>
        )}
        {filter.reposLoading && filter.reposFailure === null && (
          <Progress label={t('repoAccountFilterReposLoading')} />
        )}
        {filter.listTruncated && (
          <Typography variant="caption" color="text.secondary" sx={{ flexBasis: '100%' }}>
            {t('repoAccountFilterTruncated')}
          </Typography>
        )}
      </Box>
    </>
  );
}

function AccountFilterRow({ filter }: { filter: RepoTableAccountFilter }) {
  const { t } = useConfig();
  const selection = filter.selection;

  const chooseAccount = (accountId: string): void => {
    // Another account keeps the list that was chosen; the first one starts with the starred list.
    filter.onSelectionChange(accountId === '' ? null : { accountId, listKind: selection?.listKind ?? 'starred' });
  };
  const chooseList = (_event: unknown, value: string | null): void => {
    // The list that is already chosen gives no value when clicked again: the choice stays as it is.
    if (selection !== null && (value === 'starred' || value === 'watched')) {
      filter.onSelectionChange({ accountId: selection.accountId, listKind: value });
    }
  };

  return (
    <>
      <FilterSelect
        label={t('repoAccountFilterAccount')}
        value={selection?.accountId ?? ''}
        onChange={chooseAccount}
        displayEmpty
        minWidth={200}
        sx={{ maxWidth: '100%' }}
        ariaLabel={t('repoAccountFilterAccount')}
      >
        <MenuItem value="">{t('repoAccountFilterAllAccounts')}</MenuItem>
        {filter.accounts.map((account) => (
          <MenuItem key={account.id} value={account.id}>{accountLabel(account)}</MenuItem>
        ))}
      </FilterSelect>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={selection?.listKind ?? ''}
        disabled={selection === null}
        onChange={chooseList}
        aria-label={t('repoAccountFilterListLabel')}
        sx={{ flexShrink: 0 }}
      >
        <ToggleButton value="starred">{t('repoAccountFilterListStarred')}</ToggleButton>
        <ToggleButton value="watched">{t('repoAccountFilterListWatched')}</ToggleButton>
      </ToggleButtonGroup>
      <AccountFilterStatus filter={filter} />
    </>
  );
}

export function RepoTable({
  repos,
  sortBy,
  sortOrder,
  onSort,
  onOpenDrawer,
  onAction,
  getHasActiveTasks,
  getIsPaused,
  selectedRepoIds,
  onSelectRepo,
  onSelectAllRepos,
  sizeRangeFilter,
  onSizeRangeChange,
  draggable,
  onAddRepo,
  accountFilter,
  collectionFilter,
  emptyReason,
  onClearFilters,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}: RepoTableProps) {
  const { t } = useConfig();

  // LF-T2: when the page gives the table a page index the rows are cut into
  // pages of `pageSize`; without it every row is shown, the way the dock page
  // test and the account filter tests mount the table directly.
  const paginated = page !== undefined;
  const effectivePageSize = pageSize ?? DEFAULT_REPO_PAGE_SIZE;
  const currentPage = page ?? 0;
  const displayRepos = paginated
    ? pageSlice(repos, currentPage, effectivePageSize)
    : repos;

  // The header checkbox reflects only the rows the table shows: the current
  // page. Rows selected on another page stay selected; the checkbox toggles
  // every row on this page at once.
  const pageRepoIds = displayRepos.map(r => r.id);
  const selectedSet = new Set(selectedRepoIds);
  const allSelected = pageRepoIds.length > 0 && pageRepoIds.every(id => selectedSet.has(id));
  const someSelected = pageRepoIds.some(id => selectedSet.has(id)) && !allSelected;

  const handleSelectAll = () => {
    onSelectAllRepos(pageRepoIds, !allSelected);
  };

  const handlePageChange = (_event: unknown, newPage: number) => {
    onPageChange?.(newPage);
  };

  const handlePageSizeChange = (event: { target: { value: unknown } }) => {
    onPageSizeChange?.(Number(event.target.value));
  };

  return (
    <Box>
      {/* The account filter may need more width than the row has, so the row wraps once it is there. */}
      <Box sx={{ p: 1, display: 'flex', gap: 2, alignItems: 'center', ...(accountFilter || collectionFilter ? { flexWrap: 'wrap' } : {}) }}>
        <FilterSelect
          label={t('filterSizeRange')}
          value={sizeRangeFilter}
          onChange={(v) => onSizeRangeChange(v as SizeRangeFilter)}
          minWidth={160}
        >
          <MenuItem value="all">{t('filterAllSizes')}</MenuItem>
          <MenuItem value="lt1gb">{t('filterLessThan1GB')}</MenuItem>
          <MenuItem value="1to10gb">{t('filter1To10GB')}</MenuItem>
          <MenuItem value="gt10gb">{t('filterGreaterThan10GB')}</MenuItem>
        </FilterSelect>
        {collectionFilter && (
          // CT4 (§5.7): the active fleet filter as a chip — the × is the
          // in-table way back to every repository.
          <Chip
            size="small"
            color="primary"
            variant="outlined"
            label={collectionFilter.collectionName}
            onDelete={collectionFilter.onClear}
            deleteIcon={(
              <CancelOutlined
                aria-label={t('collectionFilterClear')}
                titleAccess={t('collectionFilterClear')}
              />
            )}
          />
        )}
        {accountFilter && <AccountFilterRow filter={accountFilter} />}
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
                  onChange={handleSelectAll}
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
            {displayRepos.length === 0 ? (
              <TableRow>
                <TableCell colSpan={draggable ? 8 : 7}>
                  {emptyReason === 'filtered' ? (
                    // Filters emptied a table of a library that has repositories:
                    // the state says so and offers the way back to every repository.
                    <EmptyState
                      illustration={<SearchOffOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
                      title={t('repoAccountFilterNoMatchTitle')}
                      description={t('repoAccountFilterNoMatchHint')}
                      action={onClearFilters ? (
                        <Button variant="outlined" onClick={onClearFilters}>
                          {t('repoAccountFilterClearFilters')}
                        </Button>
                      ) : undefined}
                    />
                  ) : (
                    <EmptyState
                      illustration={<FolderOffOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
                      title={t('noRepos')}
                      description={t('noReposHint')}
                      action={<Button variant="contained" {...(onAddRepo ? { onClick: onAddRepo } : { component: RouterLink, to: '/repositories' })}>{t('addRepo')}</Button>}
                    />
                  )}
                </TableCell>
              </TableRow>
            ) : (
              displayRepos.map((repo) => (
                <RepoRow
                  key={repo.id}
                  repo={repo}
                  onOpenDrawer={onOpenDrawer}
                  onAction={onAction}
                  hasActiveTasks={getHasActiveTasks(repo.id)}
                  isPaused={getIsPaused(repo.id)}
                  isSelected={selectedRepoIds.includes(repo.id)}
                  onSelectRepo={onSelectRepo}
                  dragSelectionRepoIds={selectedRepoIds}
                  draggable={draggable}
                />
              ))
            )}
          </TableBody>
          {paginated && repos.length > 0 && (
            <TableFooter>
              <TableRow>
                <TablePagination
                  colSpan={draggable ? 8 : 7}
                  count={repos.length}
                  page={Math.min(currentPage, pageCount(repos.length, effectivePageSize) - 1)}
                  rowsPerPage={effectivePageSize}
                  onPageChange={handlePageChange}
                  onRowsPerPageChange={handlePageSizeChange}
                  rowsPerPageOptions={[10, 25, 50, 100]}
                  labelRowsPerPage={t('paginationRowsPerPage')}
                  labelDisplayedRows={({ from, to, count }) =>
                    t('paginationDisplayedRows')
                      .replace('{from}', String(from))
                      .replace('{to}', String(to))
                      .replace('{count}', String(count))
                  }
                />
              </TableRow>
            </TableFooter>
          )}
        </Table>
      </TableContainer>
    </Box>
  );
}
