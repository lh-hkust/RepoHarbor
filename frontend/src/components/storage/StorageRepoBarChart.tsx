// Repository ranking block of the storage overview (v2): a horizontal bar
// chart of the ten largest repositories (one bar per repository, labelled
// with its name, size and share) that switches to a compact table of the
// whole ranking through "View All". Clicking a repository calls the page's
// `onRepoClick`. The same frame hosts the per-dock drill-down panel (the
// repositories of one dock) while a dock is being inspected. Purely
// presentational: the ranking and the drill-down data arrive through props.
import { useState } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import type { ReactNode } from 'react';
import type { StorageAnalysisDockRepoItem, StorageTopRepoItem } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize, platformDisplayName } from '../../utils/format';
import { pctInt, repoShare } from '../../utils/storageMetrics';
import { EmptyState } from '../shared';
import { StorageChartCard } from './StorageChartCard';
import type { StorageBlockStatus } from './StorageChartCard';

/** Repositories shown as bars before "View All" reveals the whole ranking. */
export const TOP_REPO_BARS = 10;

export interface RepoDrillPanel {
  /** Dock name shown in the drill-down title. */
  dockName: string;
  /** /api/stats/storage-analysis?group_by=dock_repository rows of the inspected dock. */
  repos: StorageAnalysisDockRepoItem[];
  status: StorageBlockStatus;
  /** Leaves the drill-down and returns to the ranking. */
  onBack: () => void;
  /** Retries the drill-down request; the button is not rendered without it. */
  onRetry?: () => void;
}

export interface StorageRepoBarChartProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** Whole ranking dataset (/api/stats/storage-top-repos?limit=1000); the share denominator is computed over all of it. */
  repos: StorageTopRepoItem[];
  /** State of the ranking request handed down by the page. */
  status: StorageBlockStatus;
  /** Retries the ranking request; the button is not rendered without it. */
  onRetry?: () => void;
  /** Opens the sync-item page of a repository; rows are not clickable without it. */
  onRepoClick?: (repoId: string) => void;
  /** Controlled platform filter (null = every platform); it only hides rows, the ranks and shares stay global. */
  platform?: string | null;
  /** Called with null when the user clears the platform filter. */
  onPlatformChange?: (platform: string | null) => void;
  /** Header action slot of the page (the legend & scope icon). */
  titleAction?: ReactNode;
  /** When set, the dock drill-down panel replaces the ranking. */
  drill?: RepoDrillPanel | null;
}

export interface RepoBarRow {
  repo: StorageTopRepoItem;
  /** 1-based rank inside the whole dataset. */
  rank: number;
  name: string;
  size: string;
  share: string;
  /** Bar length in percent of the largest repository. */
  barPct: number;
}

/** Ranks the dataset by size (largest first, stable for equal sizes). */
export function rankRepos(repos: StorageTopRepoItem[]): StorageTopRepoItem[] {
  return repos.map((repo, index) => ({ repo, index }))
    .sort((a, b) => b.repo.storage_size - a.repo.storage_size || a.index - b.index)
    .map((entry) => entry.repo);
}

/** Display rows for the given repositories; ranks and shares are taken over `all`. */
export function toRepoBarRows(repos: StorageTopRepoItem[], all: StorageTopRepoItem[]): RepoBarRow[] {
  const ranked = rankRepos(all);
  const sizes = all.map((repo) => repo.storage_size);
  const maxSize = sizes.reduce((max, size) => Math.max(max, size), 0);
  return repos.map((repo) => ({
    repo,
    rank: ranked.indexOf(repo) + 1,
    name: `${repo.repo_owner}/${repo.repo_name}`,
    size: formatSize(repo.storage_size),
    share: pctInt(repoShare(repo.storage_size, sizes)) ?? '—',
    barPct: maxSize > 0 ? (repo.storage_size / maxSize) * 100 : 0,
  }));
}

function BarRow({ row, onRepoClick }: { row: RepoBarRow; onRepoClick?: () => void }) {
  const body = (
    <>
      <Typography variant="caption" color="text.secondary" sx={{ width: 20, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
        {row.rank}
      </Typography>
      <Typography variant="body2" noWrap title={row.name} sx={{ flex: '0 1 42%', minWidth: 80 }}>
        {row.name}
      </Typography>
      <Box
        aria-hidden
        sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: 'custom.surface3', overflow: 'hidden', minWidth: 40 }}
      >
        <Box
          data-testid="repo-bar"
          sx={{ width: `${row.barPct}%`, minWidth: row.barPct > 0 ? 2 : 0, height: '100%', borderRadius: 99, bgcolor: 'primary.main' }}
        />
      </Box>
      <Typography variant="body2" sx={{ width: 64, flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {row.size}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ width: 40, flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
        {row.share}
      </Typography>
    </>
  );
  const sx = {
    display: 'flex',
    alignItems: 'center',
    gap: 1,
    width: '100%',
    minHeight: 32,
    px: 1,
    borderRadius: 1,
    textAlign: 'left',
    ...onRepoClick && { cursor: 'pointer', '&:hover, &:focus-visible': { bgcolor: 'action.hover' } },
  };
  if (!onRepoClick) {
    return <Box data-testid="repo-bar-row" sx={sx}>{body}</Box>;
  }
  return (
    <ButtonBase data-testid="repo-bar-row" onClick={onRepoClick} sx={sx} aria-label={`${row.name} ${row.size}`}>
      {body}
    </ButtonBase>
  );
}

// Clickable repository name of the table rows; mirrors the ranking rows:
// Enter and Space open the repository's sync-item page as well.
function RepoName({ name, onRepoClick }: { name: string; onRepoClick?: () => void }) {
  if (!onRepoClick) {
    return <Typography variant="body2">{name}</Typography>;
  }
  return (
    <Typography
      variant="body2"
      role="button"
      tabIndex={0}
      onClick={onRepoClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onRepoClick();
        }
      }}
      sx={{ cursor: 'pointer', width: 'fit-content', '&:hover': { color: 'primary.main' } }}
    >
      {name}
    </Typography>
  );
}

/**
 * Repository ranking: the ten largest repositories as horizontal bars
 * (name, size and share in the row; the bar length follows the size), a
 * "View All" switch to the compact table of the whole ranking, and the
 * per-dock drill-down panel while a dock is being inspected.
 */
export function StorageRepoBarChart({
  t,
  repos,
  status,
  onRetry,
  onRepoClick,
  platform = null,
  onPlatformChange,
  titleAction,
  drill = null,
}: StorageRepoBarChartProps) {
  const [expanded, setExpanded] = useState(false);
  const ranked = rankRepos(repos);
  const visible = platform === null ? ranked : ranked.filter((repo) => repo.platform === platform);
  const rows = toRepoBarRows(visible, repos);

  if (drill !== null) {
    return (
      <StorageChartCard
        heading={t('storageDockRepos').replace('{name}', drill.dockName)}
        data-tour="storage-stats-top-repos"
        data-testid="repo-ranking"
        titleAction={
          <>
            <Button size="small" variant="outlined" onClick={drill.onBack} sx={{ mr: 0.5 }}>
              {t('storageBackToOverview')}
            </Button>
            {titleAction}
          </>
        }
      >
        {drill.status === 'loading' ? (
          <Box role="status" aria-busy="true" sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 2 }}>
            <Skeleton variant="circular" width={20} height={20} />
            <Typography variant="body2" color="text.secondary">
              {t('storageLoadingDockRepos')}
            </Typography>
          </Box>
        ) : drill.status === 'error' ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 2 }}>
            <Typography variant="body2" color="text.secondary">
              {t('storageOperationFailed')}
            </Typography>
            {drill.onRetry !== undefined && (
              <Button size="small" variant="outlined" onClick={drill.onRetry}>
                {t('storageRetry')}
              </Button>
            )}
          </Box>
        ) : drill.repos.length === 0 ? (
          <EmptyState compact title={t('storageNoSyncItems')} description={t('storageNoSyncItemsHint')} />
        ) : (
          <TableContainer>
            <Table size="small" data-testid="dock-repo-table">
              <TableHead>
                <TableRow>
                  <TableCell>{t('storageRepoName')}</TableCell>
                  <TableCell align="right">{t('storageTotalSize')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...drill.repos]
                  .sort((a, b) => b.total_size - a.total_size)
                  .map((repo) => {
                    const name = `${repo.repo_owner}/${repo.repo_name}`;
                    return (
                      <TableRow key={`${repo.dock_id}:${name}`} hover>
                        <TableCell>
                          <RepoName name={name} onRepoClick={onRepoClick ? () => onRepoClick(repo.repo_id) : undefined} />
                        </TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatSize(repo.total_size)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </StorageChartCard>
    );
  }

  const filteredHint = platform !== null && repos.length > 0 && (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <Typography variant="caption" color="text.secondary" noWrap>
        {t('storageRankingFilteredByPlatform').replace('{platform}', platformDisplayName(platform))}
      </Typography>
      {onPlatformChange !== undefined && (
        <Button size="small" onClick={() => onPlatformChange(null)} sx={{ p: 0, minWidth: 0 }}>
          {t('storageClearFilter')}
        </Button>
      )}
    </Box>
  );
  const viewAll = visible.length > TOP_REPO_BARS && (
    <Button
      size="small"
      aria-expanded={expanded}
      onClick={() => setExpanded((prev) => !prev)}
      sx={{ p: 0, minWidth: 0 }}
    >
      {expanded ? t('storageCollapseAll') : t('storageViewAll')}
    </Button>
  );

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <Box role="status" aria-busy="true" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} variant="rounded" height={32} />
        ))}
      </Box>
    );
  } else if (status === 'error') {
    body = (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 3 }}>
        <Typography variant="body2" color="text.secondary">
          {t('storageTopReposLoadError')}
        </Typography>
        {onRetry !== undefined && (
          <Button size="small" variant="outlined" onClick={onRetry}>
            {t('storageRetry')}
          </Button>
        )}
      </Box>
    );
  } else if (rows.length === 0) {
    body = (
      <>
        {filteredHint}
        <EmptyState
          compact
          title={t('storageNoTopRepos')}
          description={repos.length > 0 ? undefined : t('storageNoTopReposHint')}
        />
      </>
    );
  } else {
    body = (
      <>
        {filteredHint}
        {expanded ? (
          <TableContainer>
            <Table size="small" data-testid="repo-table">
              <TableHead>
                <TableRow>
                  <TableCell>{t('storageRepoName')}</TableCell>
                  <TableCell align="right">{t('storageTotalSize')}</TableCell>
                  <TableCell align="right">{t('storageRepoShare')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.repo.dock_id}:${row.name}`} hover>
                    <TableCell>
                      <RepoName name={row.name} onRepoClick={onRepoClick ? () => onRepoClick(row.repo.repo_id) : undefined} />
                    </TableCell>
                    <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {row.size}
                    </TableCell>
                    <TableCell align="right">{row.share}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Box data-testid="repo-bar-list" sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            {rows.slice(0, TOP_REPO_BARS).map((row) => (
              <BarRow key={`${row.repo.dock_id}:${row.name}`} row={row} onRepoClick={onRepoClick ? () => onRepoClick(row.repo.repo_id) : undefined} />
            ))}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ mt: 'auto' }}>
          {t('storageRankingTotalSummary')
            .replace('{size}', formatSize(repos.reduce((sum, repo) => sum + repo.storage_size, 0)))
            .replace('{count}', String(repos.length))}
        </Typography>
      </>
    );
  }

  return (
    <StorageChartCard
      heading={t('storageRankingTitle')}
      data-tour="storage-stats-top-repos"
      data-testid="repo-ranking"
      titleAction={
        <>
          {viewAll}
          {titleAction}
        </>
      }
    >
      {body}
    </StorageChartCard>
  );
}
