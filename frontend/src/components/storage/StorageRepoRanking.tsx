// Repository ranking block for the storage dashboard (task T4b).
//
// The component owns its ranking and per-dock drill-down requests; the dock
// list is passed in by the page (Q2). Each row is a "repo x dock" combination;
// the share denominator and the total summary are computed from the whole
// ranking dataset of the current dock scope, before the platform filter (R14,
// Q5). Rows are fetched without relying on the backend default limit by
// passing limit=1000 explicitly (Q6).
import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  FormControl,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Skeleton,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { TranslationKey } from '../../i18n';
import { api } from '../../api';
import type {
  DockStorageStats,
  StorageAnalysisDockRepoItem,
  StorageTopRepoItem,
} from '../../domain';
import { EmptyState, SectionHeader } from '../shared';
import { formatSize, platformDisplayName } from '../../utils/format';
import { pctInt, repoShare } from '../../utils/storageMetrics';
import { logger } from '../../utils/logger';

export interface StorageRepoRankingProps {
  /** Translation function provided by the page (see TrendTab in StorageStatsView). */
  t: (key: TranslationKey) => string;
  /** Dock list taken from the page's storage stats request (Q2). */
  docks: DockStorageStats[];
  /** Re-fetches the ranking whenever this value changes. */
  refreshKey?: number | string;
  /** Controlled platform filter chosen by the platform row; null or absent = all platforms. */
  platform?: string | null;
  /** Called with null when the user clears the platform filter. */
  onPlatformChange?: (platform: string | null) => void;
  /** Controlled per-dock drill-down; non-empty shows the drill panel instead of the list. */
  drillDockId?: string | null;
  /** Called with null when the user leaves the drill-down panel. */
  onDrillDockChange?: (dockId: string | null) => void;
  /** Notifies the page of dock filter changes; null = all docks. */
  onDockFilterChange?: (dockId: string | null) => void;
  /** Opens the sync-item page for a repository (existing ranking row behaviour). */
  onRepoClick?: (repoId: string) => void;
}

const RANKING_LIMIT = 1000;

export function StorageRepoRanking({
  t,
  docks,
  refreshKey,
  platform = null,
  onPlatformChange,
  drillDockId = null,
  onDrillDockChange,
  onDockFilterChange,
  onRepoClick,
}: StorageRepoRankingProps) {
  const theme = useTheme();
  const isLg = useMediaQuery(theme.breakpoints.up('lg'));
  const isMd = useMediaQuery(theme.breakpoints.only('md'));

  // Ranking list (current dock scope).
  const [dockFilter, setDockFilter] = useState<string | null>(null);
  const [repos, setRepos] = useState<StorageTopRepoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});

  // Per-dock drill-down panel.
  const [drillRepos, setDrillRepos] = useState<StorageAnalysisDockRepoItem[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState(false);

  const fetchRanking = useCallback(async (dockId: string | null) => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await api.getStorageTopRepos(RANKING_LIMIT, dockId ?? undefined);
      setRepos(data);
    } catch (e) {
      logger.warn('storage stats: top repos fetch failed:', e);
      setRepos([]);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRanking(dockFilter);
  }, [dockFilter, refreshKey, fetchRanking]);

  const fetchDrill = useCallback(async (dockId: string) => {
    setDrillLoading(true);
    setDrillError(false);
    try {
      const data = await api.getStorageAnalysis({ group_by: 'dock_repository', dock_id: dockId });
      setDrillRepos(Array.isArray(data) ? (data as StorageAnalysisDockRepoItem[]) : []);
    } catch (e) {
      logger.warn('storage stats: dock repos fetch failed:', e);
      setDrillRepos([]);
      setDrillError(true);
    } finally {
      setDrillLoading(false);
    }
  }, []);

  useEffect(() => {
    if (drillDockId) {
      fetchDrill(drillDockId);
    }
  }, [drillDockId, fetchDrill]);

  // The dataset is every repository returned for the current dock scope; the
  // platform filter only hides rows (the denominator, ranks and totals stay).
  const dataset = repos;
  const datasetTotal = dataset.reduce((sum, repo) => sum + repo.storage_size, 0);
  const maxSize = dataset.reduce((max, repo) => Math.max(max, repo.storage_size), 0);
  const visibleRows = platform ? dataset.filter((repo) => repo.platform === platform) : dataset;
  const showAll = expanded || visibleRows.length <= 5;
  const displayedRows = showAll ? visibleRows : visibleRows.slice(0, 5);
  const showViewAll = visibleRows.length > 5;
  const allSizes = dataset.map((repo) => repo.storage_size);

  const handleDockChange = (value: string) => {
    const next = value === '' ? null : value;
    setDockFilter(next);
    onDockFilterChange?.(next);
  };

  const drillName = docks.find((dock) => dock.dock_id === drillDockId)?.dock_name ?? drillDockId;

  return (
    <Card data-tour="storage-stats-top-repos" data-testid="repo-ranking">
      <CardContent sx={{ p: 2 }}>
        <SectionHeader
          title={t('storageRankingTitle')}
          action={
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              {docks.length >= 2 && (
                <FormControl size="small" sx={{ minWidth: 140 }}>
                  <InputLabel id="repo-ranking-dock-label">{t('storageTopRepoDock')}</InputLabel>
                  <Select
                    labelId="repo-ranking-dock-label"
                    label={t('storageTopRepoDock')}
                    value={dockFilter ?? ''}
                    onChange={(e) => handleDockChange(String(e.target.value))}
                  >
                    <MenuItem value="">{t('storageAllDocks')}</MenuItem>
                    {docks.map((dock) => (
                      <MenuItem key={dock.dock_id} value={dock.dock_id}>
                        {dock.dock_name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}
              {showViewAll && (
                <Button
                  size="small"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((prev) => !prev)}
                >
                  {expanded ? t('storageCollapseAll') : t('storageViewAll')}
                </Button>
              )}
            </Box>
          }
        />

        {drillDockId ? (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
              {onDrillDockChange && (
                <Button size="small" variant="outlined" onClick={() => onDrillDockChange(null)}>
                  {t('storageBackToOverview')}
                </Button>
              )}
              <Typography variant="h6">
                {t('storageDockRepos').replace('{name}', drillName ?? '')}
              </Typography>
            </Box>

            {drillLoading ? (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 2 }}>
                <CircularProgress size={20} />
                <Typography variant="body2" color="text.secondary">
                  {t('storageLoadingDockRepos')}
                </Typography>
              </Box>
            ) : drillError ? (
              <Box
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 1,
                  py: 2,
                }}
              >
                <Typography variant="body2" color="text.secondary">
                  {t('storageOperationFailed')}
                </Typography>
                <Button size="small" variant="outlined" onClick={() => fetchDrill(drillDockId)}>
                  {t('storageRetry')}
                </Button>
              </Box>
            ) : drillRepos.length === 0 ? (
              <EmptyState
                compact
                title={t('storageNoSyncItems')}
                description={t('storageNoSyncItemsHint')}
              />
            ) : (
              <Box role="table">
                <Box
                  role="row"
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    px: 1,
                    pb: 0.5,
                    borderBottom: '1px solid',
                    borderColor: 'custom.borderSubtle',
                  }}
                >
                  <Box role="columnheader" sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('storageRepoName')}
                    </Typography>
                  </Box>
                  <Box role="columnheader" sx={{ textAlign: 'right' }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('storageTotalSize')}
                    </Typography>
                  </Box>
                  <Box role="columnheader" sx={{ textAlign: 'right' }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('storagePlatformSourceSize')}
                    </Typography>
                  </Box>
                  <Box role="columnheader" sx={{ textAlign: 'right' }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('storagePlatformReleaseSize')}
                    </Typography>
                  </Box>
                </Box>
                {[...drillRepos]
                  .sort((a, b) => b.total_size - a.total_size)
                  .map((repo) => (
                    <Box
                      key={`${repo.dock_id}:${repo.repo_owner}/${repo.repo_name}`}
                      role="row"
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        minHeight: 40,
                        px: 1,
                        borderBottom: '1px solid',
                        borderColor: 'custom.borderSubtle',
                      }}
                    >
                      <Box role="cell" sx={{ flex: 1, minWidth: 0 }}>
                        <RepoName
                          name={`${repo.repo_owner}/${repo.repo_name}`}
                          onRepoClick={onRepoClick ? () => onRepoClick(repo.repo_id) : undefined}
                        />
                      </Box>
                      <Box role="cell" sx={{ textAlign: 'right' }}>
                        <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatSize(repo.total_size)}
                        </Typography>
                      </Box>
                      <Box role="cell" sx={{ textAlign: 'right' }}>
                        <Typography variant="body2">{formatSize(repo.source_size)}</Typography>
                      </Box>
                      <Box role="cell" sx={{ textAlign: 'right' }}>
                        <Typography variant="body2">{formatSize(repo.release_size)}</Typography>
                      </Box>
                    </Box>
                  ))}
              </Box>
            )}
          </>
        ) : loading ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, pt: 1 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} variant="text" sx={{ height: 44 }} />
            ))}
          </Box>
        ) : loadError ? (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 1,
              py: 3,
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {t('storageTopReposLoadError')}
            </Typography>
            <Button size="small" variant="outlined" onClick={() => fetchRanking(dockFilter)}>
              {t('storageRetry')}
            </Button>
          </Box>
        ) : displayedRows.length === 0 ? (
          dataset.length > 0 ? (
            // The dataset is non-empty; only the platform filter hides every
            // row, so keep the filtered-by-platform hint and the clear entry
            // instead of falling back to the generic empty state.
            <>
              {platform && (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <Typography variant="caption" color="text.secondary">
                    {t('storageRankingFilteredByPlatform').replace('{platform}', platformDisplayName(platform))}
                  </Typography>
                  {onPlatformChange && (
                    <Button size="small" onClick={() => onPlatformChange(null)}>
                      {t('storageClearFilter')}
                    </Button>
                  )}
                </Box>
              )}
              <EmptyState compact title={t('storageNoTopRepos')} />
            </>
          ) : (
            <EmptyState
              compact
              title={t('storageNoTopRepos')}
              description={dockFilter ? t('storageNoSyncItemsHint') : t('storageNoTopReposHint')}
            />
          )
        ) : (
          <>
            {platform && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Typography variant="caption" color="text.secondary">
                  {t('storageRankingFilteredByPlatform').replace('{platform}', platformDisplayName(platform))}
                </Typography>
                {onPlatformChange && (
                  <Button size="small" onClick={() => onPlatformChange(null)}>
                    {t('storageClearFilter')}
                  </Button>
                )}
              </Box>
            )}
            <Box role="table" sx={{ mt: platform ? 0 : 1 }}>
              <Box
                role="row"
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  px: 1,
                  pb: 0.5,
                  borderBottom: '1px solid',
                  borderColor: 'custom.borderSubtle',
                }}
              >
                <Box role="columnheader" sx={{ width: 44, flexShrink: 0 }}>
                  <Typography variant="caption" color="text.secondary">
                    {t('storageRankingRank')}
                  </Typography>
                </Box>
                <Box role="columnheader" sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="caption" color="text.secondary">
                    {t('storageRepoName')}
                  </Typography>
                </Box>
                {isMd ? (
                  <Box role="columnheader" sx={{ textAlign: 'right' }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('storageTotalSize')}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block' }}
                    >
                      {t('storageRepoShare')}
                    </Typography>
                  </Box>
                ) : (
                  <>
                    <Box role="columnheader" sx={{ textAlign: 'right' }}>
                      <Typography variant="caption" color="text.secondary">
                        {t('storageTotalSize')}
                      </Typography>
                    </Box>
                    <Box role="columnheader" sx={{ textAlign: 'right', width: 64 }}>
                      <Typography variant="caption" color="text.secondary">
                        {t('storageRepoShare')}
                      </Typography>
                    </Box>
                  </>
                )}
                {isLg && <Box role="columnheader" sx={{ width: 120, flexShrink: 0, pl: 2 }} />}
                {!isLg && <Box role="columnheader" sx={{ width: 40, flexShrink: 0 }} />}
              </Box>
              {displayedRows.map((repo) => {
                const rowKey = `${repo.dock_id}:${repo.repo_owner}/${repo.repo_name}`;
                const rowIsOpen = expandedRows[rowKey] === true;
                const rank = dataset.indexOf(repo) + 1;
                const share = pctInt(repoShare(repo.storage_size, allSizes));
                const barValue = maxSize > 0 ? (repo.storage_size / maxSize) * 100 : 0;
                return (
                  <Box
                    key={rowKey}
                    role="row"
                    sx={{
                      display: 'flex',
                      flexDirection: 'column',
                      borderBottom: '1px solid',
                      borderColor: 'custom.borderSubtle',
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', minHeight: 44, px: 1 }}>
                      <Box role="cell" sx={{ width: 44, flexShrink: 0 }}>
                        <Typography variant="body2" color="text.secondary">
                          {rank}
                        </Typography>
                      </Box>
                      <Box role="cell" sx={{ flex: 1, minWidth: 0 }}>
                        <RepoName
                          name={`${repo.repo_owner}/${repo.repo_name}`}
                          onRepoClick={onRepoClick ? () => onRepoClick(repo.repo_id) : undefined}
                        />
                        {isLg && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: 'block' }}
                          >
                            {t('storageRepoMeta')
                              .replace('{platform}', platformDisplayName(repo.platform))
                              .replace('{dock}', repo.dock_name)
                              .replace('{count}', String(repo.sync_items_count))}
                          </Typography>
                        )}
                      </Box>
                      {isMd ? (
                        <Box role="cell" sx={{ textAlign: 'right' }}>
                          <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                            {formatSize(repo.storage_size)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                            {share ?? t('storageStatsUnavailable')}
                          </Typography>
                        </Box>
                      ) : (
                        <>
                          <Box role="cell" sx={{ textAlign: 'right' }}>
                            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                              {formatSize(repo.storage_size)}
                            </Typography>
                          </Box>
                          <Box role="cell" sx={{ textAlign: 'right', width: 64 }}>
                            <Typography variant="body2">
                              {share ?? t('storageStatsUnavailable')}
                            </Typography>
                          </Box>
                        </>
                      )}
                      {isLg && (
                        <Box role="cell" sx={{ width: 120, flexShrink: 0, pl: 2 }}>
                          <LinearProgress
                            variant="determinate"
                            value={barValue}
                            aria-hidden
                            sx={{
                              height: 3,
                              borderRadius: 99,
                              '& .MuiLinearProgress-bar': {
                                borderRadius: 99,
                                bgcolor: 'primary.main',
                              },
                            }}
                          />
                        </Box>
                      )}
                      {!isLg && (
                        <Box role="cell" sx={{ width: 40, flexShrink: 0 }}>
                          <IconButton
                            size="small"
                            aria-label={t('storageRankingRowDetails').replace(
                              '{name}',
                              `${repo.repo_owner}/${repo.repo_name}`,
                            )}
                            aria-expanded={rowIsOpen}
                            onClick={() =>
                              setExpandedRows((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }))
                            }
                          >
                            <ExpandMoreIcon
                              sx={{ transform: rowIsOpen ? 'rotate(180deg)' : undefined }}
                            />
                          </IconButton>
                        </Box>
                      )}
                    </Box>
                    {!isLg && (
                      <Box
                        data-open={rowIsOpen ? 'true' : 'false'}
                        sx={{
                          display: rowIsOpen ? 'block' : 'none',
                          pl: 5,
                          pr: 1,
                          pb: 0.75,
                        }}
                      >
                        {rowIsOpen && (
                          <Typography variant="caption" color="text.secondary">
                            {t('storageRepoMeta')
                              .replace('{platform}', platformDisplayName(repo.platform))
                              .replace('{dock}', repo.dock_name)
                              .replace('{count}', String(repo.sync_items_count))}
                          </Typography>
                        )}
                      </Box>
                    )}
                  </Box>
                );
              })}
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t('storageRankingTotalSummary')
                .replace('{size}', formatSize(datasetTotal))
                .replace('{count}', String(dataset.length))}
            </Typography>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// Clickable repository name; mirrors the existing ranking row behaviour that
// opens the repository's sync-item page (see StorageStatsView onRepoClick).
function RepoName({
  name,
  onRepoClick,
}: {
  name: string;
  onRepoClick?: () => void;
}) {
  if (!onRepoClick) {
    return (
      <Typography variant="body2" sx={{ width: 'fit-content' }}>
        {name}
      </Typography>
    );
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
      sx={{
        cursor: 'pointer',
        width: 'fit-content',
        '&:hover': { color: 'primary.main' },
      }}
    >
      {name}
    </Typography>
  );
}
