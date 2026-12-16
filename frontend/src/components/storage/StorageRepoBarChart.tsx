// Repository ranking block of the storage overview (v2): a horizontal bar
// chart of the ten largest repositories (one bar per repository, labelled
// with its name, size and share) that switches to a compact table of the
// whole ranking through "View All". A header toggle switches the ranking
// metric between the total size and the 7-day / 30-day growth of each row
// (the increment of its `growth` window), which reorders the rows, draws the
// bars against the largest increment and shows signed numbers instead of
// shares. Clicking a repository calls the page's `onRepoClick`. The same
// frame hosts the per-dock drill-down panel (the repositories of one dock)
// while a dock is being inspected. Purely presentational: the ranking and the
// drill-down data arrive through props.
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
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import type { ReactNode } from 'react';
import type { StorageAnalysisDockRepoItem, StorageTopRepoItem } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize, platformDisplayName } from '../../utils/format';
import {
  dockRepoKey,
  growthBarPct,
  growthByDockRepo,
  growthWindowOf,
  maxAbsDelta,
  metricWindowDays,
  partitionByMetric,
  pctInt,
  rankBySize,
  repoShare,
  signedPct1,
  signedSize,
  summarizeGrowth,
} from '../../utils/storageMetrics';
import type { GrowthSummary, RankingMetric } from '../../utils/storageMetrics';
import { EmptyState } from '../shared';
import { StorageChartCard } from './StorageChartCard';
import type { StorageBlockStatus } from './StorageChartCard';

/** Repositories shown as bars before "View All" reveals the whole ranking. */
export const TOP_REPO_BARS = 10;

/** Buttons of the ranking metric toggle, in display order. */
const RANKING_METRICS: ReadonlyArray<{ value: RankingMetric; label: TranslationKey }> = [
  { value: 'total', label: 'storageRankingMetricTotal' },
  { value: '7d', label: 'storageRankingMetric7d' },
  { value: '30d', label: 'storageRankingMetric30d' },
];

// Fixed widths (px) of the numeric columns of a ranking row. Every row is its
// own flex container, so the tracks only stay equally wide (and the bar
// lengths comparable) when all other columns have the same width in each row.
const SIZE_COLUMN_WIDTH = 64;
const SHARE_COLUMN_WIDTH = 40;
// Wide enough for "+1023.9 MB" and for the "not enough data" caption.
const DELTA_COLUMN_WIDTH = 96;
// Width of the "N day(s)" note column, reserved by every row while any row shows it.
const WINDOW_NOTE_WIDTH = 72;
const RATE_COLUMN_WIDTH = 52;

// The controls of the card header: one compact group so the section header
// spreads only the title and the group, not the controls between themselves.
const HEADER_ACTIONS_SX = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5, columnGap: 0.5 } as const;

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
  /** Whole ranking dataset (/api/stats/storage-top-repos?limit=1000); shares, increments, ranks and the summary are computed over all of it. */
  repos: StorageTopRepoItem[];
  /** State of the ranking request handed down by the page. */
  status: StorageBlockStatus;
  /** Retries the ranking request; the button is not rendered without it. */
  onRetry?: () => void;
  /** Opens the sync-item page of a repository; rows are not clickable without it. */
  onRepoClick?: (repoId: string) => void;
  /** Controlled platform filter (null = every platform); it only hides rows, the ranks, bars and summary stay global. */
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
  /** 1-based rank inside the whole dataset under the current metric; null when the row has no data for the metric. */
  rank: number | null;
  name: string;
  /** Total size of the row; the number shown under the total metric. */
  size: string;
  share: string;
  /** Bar length in percent of the largest value of the metric (size or absolute increment). */
  barPct: number;
  /** Signed increment under a growth metric; null under the total metric and without data for the metric. */
  delta: string | null;
  /** Growth rate with one decimal and a sign; null when there is no rate. */
  rate: string | null;
  /** Day count when the window is shorter than the metric's length; null for complete windows. */
  partialDays: number | null;
  /** Direction of a non-zero increment; null for a zero increment and without data. */
  direction: 'grow' | 'shrink' | null;
}

/** Ranks the dataset by size (largest first, stable for equal sizes). */
export function rankRepos(repos: StorageTopRepoItem[]): StorageTopRepoItem[] {
  return rankBySize(repos);
}

/**
 * Display rows for the given repositories under a ranking metric. Ranks,
 * bar lengths and shares are taken over `all`, so a filtered subset keeps
 * the global figures.
 */
export function toRepoBarRows(
  repos: StorageTopRepoItem[],
  all: StorageTopRepoItem[],
  metric: RankingMetric = 'total',
): RepoBarRow[] {
  const { ranked } = partitionByMetric(all, metric);
  const sizes = all.map((repo) => repo.storage_size);
  const maxSize = sizes.reduce((max, size) => Math.max(max, size), 0);
  const largestDelta = maxAbsDelta(ranked, metric);
  const windowDays = metricWindowDays(metric);
  return repos.map((repo) => {
    const window = growthWindowOf(repo, metric);
    const rankIndex = ranked.indexOf(repo);
    return {
      repo,
      rank: rankIndex >= 0 ? rankIndex + 1 : null,
      name: `${repo.repo_owner}/${repo.repo_name}`,
      size: formatSize(repo.storage_size),
      share: pctInt(repoShare(repo.storage_size, sizes)) ?? '—',
      barPct:
        metric === 'total'
          ? maxSize > 0
            ? (repo.storage_size / maxSize) * 100
            : 0
          : growthBarPct(window?.delta ?? null, largestDelta),
      delta: window === null ? null : signedSize(window.delta),
      rate: window === null ? null : signedPct1(window.rate_pct),
      partialDays:
        window !== null && windowDays !== null && window.calendar_days < windowDays
          ? window.calendar_days
          : null,
      direction: window === null || window.delta === 0 ? null : window.delta < 0 ? 'shrink' : 'grow',
    };
  });
}

// Fills the growth summary template: the net increment is signed, the data
// date is a dash when no row has data.
function formatGrowthSummary(template: string, summary: GrowthSummary): string {
  return template
    .replace('{size}', signedSize(summary.netDelta))
    .replace('{count}', String(summary.count))
    .replace('{date}', summary.toDate ?? '—');
}

// A shrunken row keeps the colour of a grown one and adds diagonal hatching
// instead of switching to red or green: the signed number carries the direction.
const HATCHED_BAR_SX = {
  color: 'primary.main',
  backgroundImage: 'repeating-linear-gradient(135deg, currentColor 0 4px, transparent 4px 8px)',
} as const;

interface IncrementValueProps {
  /** Signed increment; null when the row has no data for the metric. */
  delta: string | null;
  /** Text shown in place of the increment of a row without data. */
  insufficientLabel: string;
}

// The increment of a growth row (bar row or table cell): the signed number;
// rows without data show a lighter "not enough data".
function IncrementValue({ delta, insufficientLabel }: IncrementValueProps) {
  if (delta === null) {
    return (
      <Typography variant="caption" color="text.secondary">
        {insufficientLabel}
      </Typography>
    );
  }
  return (
    <Typography variant="body2" component="span" sx={{ fontVariantNumeric: 'tabular-nums' }}>
      {delta}
    </Typography>
  );
}

// The small grey note behind an increment whose window is shorter than the
// metric's length, e.g. "(3 day(s))"; nothing for complete windows.
function WindowNote({ note }: { note: string | null }) {
  if (note === null) return null;
  return (
    <Typography
      variant="caption"
      component="span"
      color="text.secondary"
      data-testid="repo-window-note"
      sx={{ fontVariantNumeric: 'tabular-nums' }}
    >
      {` (${note})`}
    </Typography>
  );
}

interface BarRowProps {
  row: RepoBarRow;
  metric: RankingMetric;
  insufficientLabel: string;
  /** Text of the "N day(s)" note behind the increment; null for complete windows. */
  windowNote: string | null;
  /** Whether any visible row shows the note, so every row reserves its width. */
  noteColumn: boolean;
  onRepoClick?: () => void;
}

function BarRow({ row, metric, insufficientLabel, windowNote, noteColumn, onRepoClick }: BarRowProps) {
  const growth = metric !== 'total';
  const number = growth ? row.delta ?? insufficientLabel : row.size;
  const body = (
    <>
      <Typography variant="caption" color="text.secondary" sx={{ width: 20, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
        {row.rank ?? '—'}
      </Typography>
      <Typography variant="body2" noWrap title={row.name} sx={{ flex: '0 1 42%', minWidth: 80 }}>
        {row.name}
      </Typography>
      <Box
        aria-hidden
        sx={{ flex: 1, height: 8, borderRadius: 99, bgcolor: 'custom.surface3', overflow: 'hidden', minWidth: 40 }}
      >
        {(!growth || row.barPct > 0) && (
          <Box
            data-testid="repo-bar"
            sx={{
              width: `${row.barPct}%`,
              minWidth: row.barPct > 0 ? 2 : 0,
              height: '100%',
              borderRadius: 99,
              ...(row.direction === 'shrink' ? HATCHED_BAR_SX : { bgcolor: 'primary.main' }),
            }}
          />
        )}
      </Box>
      {growth ? (
        <>
          <Box
            sx={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'baseline',
            }}
          >
            <Box sx={{ width: DELTA_COLUMN_WIDTH, textAlign: 'right', whiteSpace: 'nowrap' }}>
              <IncrementValue delta={row.delta} insufficientLabel={insufficientLabel} />
            </Box>
            {noteColumn && (
              <Box sx={{ width: WINDOW_NOTE_WIDTH, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <WindowNote note={windowNote} />
              </Box>
            )}
          </Box>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ width: RATE_COLUMN_WIDTH, flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
          >
            {row.rate ?? '—'}
          </Typography>
        </>
      ) : (
        <>
          <Typography variant="body2" sx={{ width: SIZE_COLUMN_WIDTH, flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            {row.size}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ width: SHARE_COLUMN_WIDTH, flexShrink: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            {row.share}
          </Typography>
        </>
      )}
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
  const dataDirection = row.direction ?? undefined;
  if (!onRepoClick) {
    return (
      <Box data-testid="repo-bar-row" data-direction={dataDirection} sx={sx}>
        {body}
      </Box>
    );
  }
  return (
    <ButtonBase
      data-testid="repo-bar-row"
      data-direction={dataDirection}
      onClick={onRepoClick}
      sx={sx}
      aria-label={`${row.name} ${number}`}
    >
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

interface MetricToggleProps {
  t: (key: TranslationKey) => string;
  metric: RankingMetric;
  onChange: (metric: RankingMetric) => void;
}

// The ranking metric switch of the card header: an exclusive toggle group
// rather than tabs, which would read as page navigation beside the page tabs.
function MetricToggle({ t, metric, onChange }: MetricToggleProps) {
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={metric}
      aria-label={t('storageRankingMetricLabel')}
      onChange={(_, value: RankingMetric | null) => {
        if (value !== null) {
          onChange(value);
        }
      }}
    >
      {RANKING_METRICS.map(({ value, label }) => (
        <ToggleButton key={value} value={value} aria-pressed={metric === value}>
          {t(label)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}

/**
 * Repository ranking: the ten largest repositories as horizontal bars
 * (name, size and share in the row; the bar length follows the size), a
 * "View All" switch to the compact table of the whole ranking, a header
 * toggle between the total size and the 7-day / 30-day growth ranking, and
 * the per-dock drill-down panel while a dock is being inspected.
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
  // The selected metric is component state like the "View All" expansion: it
  // survives a round trip through the drill-down panel and resets on reload.
  const [expanded, setExpanded] = useState(false);
  const [metric, setMetric] = useState<RankingMetric>('total');
  const growth = metric !== 'total';
  const { ranked, insufficient } = partitionByMetric(repos, metric);
  // Rows without data for the metric follow the ranked rows, in total-size order.
  const ordered = growth ? [...ranked, ...insufficient] : ranked;
  const visible = platform === null ? ordered : ordered.filter((repo) => repo.platform === platform);
  const rows = toRepoBarRows(visible, repos, metric);
  const metricToggle = <MetricToggle t={t} metric={metric} onChange={setMetric} />;
  const insufficientLabel = t('storageDataInsufficient');
  const windowDays = metricWindowDays(metric);
  // The note behind an increment whose window is shorter than the metric.
  const windowNoteOf = (calendarDays: number): string | null =>
    windowDays !== null && calendarDays < windowDays
      ? t('storageRankingPartialWindow').replace('{days}', String(calendarDays))
      : null;

  if (drill !== null) {
    // Under a growth metric every drill-down row looks up its increment in the
    // ranking response by "dock id + repository id"; no second request is made.
    const drillGrowth = growth ? growthByDockRepo(repos, metric) : null;
    return (
      <StorageChartCard
        heading={t('storageDockRepos').replace('{name}', drill.dockName)}
        data-tour="storage-stats-top-repos"
        data-testid="repo-ranking"
        titleAction={
          <Box sx={HEADER_ACTIONS_SX}>
            {metricToggle}
            <Button size="small" variant="outlined" onClick={drill.onBack}>
              {t('storageBackToOverview')}
            </Button>
            {titleAction}
          </Box>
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
                  {growth && <TableCell align="right">{t('storageRankingDelta')}</TableCell>}
                  <TableCell align="right">{t('storageTotalSize')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {[...drill.repos]
                  // Rows with an increment come first (largest first, ties by
                  // total size); rows without data follow in total-size order.
                  .sort((a, b) => {
                    if (drillGrowth === null) return b.total_size - a.total_size;
                    const windowA = drillGrowth.get(dockRepoKey(a.dock_id, a.repo_id)) ?? null;
                    const windowB = drillGrowth.get(dockRepoKey(b.dock_id, b.repo_id)) ?? null;
                    if (windowA === null || windowB === null) {
                      if (windowA !== windowB) return windowA === null ? 1 : -1;
                      return b.total_size - a.total_size;
                    }
                    return windowB.delta - windowA.delta || b.total_size - a.total_size;
                  })
                  .map((repo) => {
                    const name = `${repo.repo_owner}/${repo.repo_name}`;
                    const window = drillGrowth?.get(dockRepoKey(repo.dock_id, repo.repo_id)) ?? null;
                    return (
                      <TableRow key={`${repo.dock_id}:${name}`} hover>
                        <TableCell>
                          <RepoName name={name} onRepoClick={onRepoClick ? () => onRepoClick(repo.repo_id) : undefined} />
                        </TableCell>
                        {growth && (
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                            <IncrementValue
                              delta={window === null ? null : signedSize(window.delta)}
                              insufficientLabel={insufficientLabel}
                            />
                            <WindowNote note={window === null ? null : windowNoteOf(window.calendar_days)} />
                          </TableCell>
                        )}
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
  const noteColumn = rows.some((row) => row.partialDays !== null);
  const summary =
    metric === 'total'
      ? t('storageRankingTotalSummary')
          .replace('{size}', formatSize(repos.reduce((sum, repo) => sum + repo.storage_size, 0)))
          .replace('{count}', String(repos.length))
      : formatGrowthSummary(t('storageRankingGrowthSummary'), summarizeGrowth(ranked, metric));
  // Under a growth metric the explanation is only due when no row of the whole
  // dataset has data; a platform filter that hides every ranked row shows the
  // rows as "not enough data" without the explanation.
  const insufficientHint =
    growth && ranked.length === 0 && status === 'ready' && rows.length > 0 ? (
      <Typography variant="caption" color="text.secondary" data-testid="repo-growth-insufficient-hint">
        {t('storageRankingGrowthInsufficientHint')}
      </Typography>
    ) : undefined;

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
                  {growth ? (
                    <>
                      <TableCell align="right">{t('storageRankingDelta')}</TableCell>
                      <TableCell align="right">{t('storageRankingGrowthRate')}</TableCell>
                      <TableCell align="right">{t('storageTotalSize')}</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell align="right">{t('storageTotalSize')}</TableCell>
                      <TableCell align="right">{t('storageRepoShare')}</TableCell>
                    </>
                  )}
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={`${row.repo.dock_id}:${row.name}`} hover>
                    <TableCell>
                      <RepoName name={row.name} onRepoClick={onRepoClick ? () => onRepoClick(row.repo.repo_id) : undefined} />
                    </TableCell>
                    {growth ? (
                      <>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <IncrementValue
                            delta={row.delta}
                            insufficientLabel={insufficientLabel}
                          />
                          <WindowNote note={row.partialDays === null ? null : windowNoteOf(row.partialDays)} />
                        </TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {row.rate ?? '—'}
                        </TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {row.size}
                        </TableCell>
                      </>
                    ) : (
                      <>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                          {row.size}
                        </TableCell>
                        <TableCell align="right">{row.share}</TableCell>
                      </>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Box data-testid="repo-bar-list" sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            {rows.slice(0, TOP_REPO_BARS).map((row) => (
              <BarRow
                key={`${row.repo.dock_id}:${row.name}`}
                row={row}
                metric={metric}
                insufficientLabel={insufficientLabel}
                windowNote={row.partialDays === null ? null : windowNoteOf(row.partialDays)}
                noteColumn={noteColumn}
                onRepoClick={onRepoClick ? () => onRepoClick(row.repo.repo_id) : undefined}
              />
            ))}
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ mt: 'auto' }}>
          {summary}
        </Typography>
      </>
    );
  }

  return (
    <StorageChartCard
      heading={t('storageRankingTitle')}
      data-tour="storage-stats-top-repos"
      data-testid="repo-ranking"
      caption={insufficientHint}
      titleAction={
        <Box sx={HEADER_ACTIONS_SX}>
          {metricToggle}
          {viewAll}
          {titleAction}
        </Box>
      }
    >
      {body}
    </StorageChartCard>
  );
}
