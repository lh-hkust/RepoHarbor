import { Box, Button, Skeleton, Tooltip, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import type {
  DiskUsageResponse,
  Settings,
  StorageOverview,
  StorageStats,
  StorageTrendPoint,
} from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import {
  buildDiskLayout,
  dailyGrowthRate,
  diskScanFreshness,
  forecastDiskFull,
  isBelowThreshold,
  pct1,
  signedSize,
  sumNullable,
  windowGrowth,
} from '../../utils/storageMetrics';
import type { DiskRow, Freshness } from '../../utils/storageMetrics';
import { LegendDot } from '../shared';

export interface StorageDiskRowsProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** /api/disk-usage result fetched once by the page (Q2); null while pending or failed. */
  diskUsage: DiskUsageResponse | null;
  /** /api/stats/storage result fetched once by the page; null while pending or failed. */
  stats: StorageStats | null;
  /** /api/stats/storage-overview result fetched once by the page; null while pending or failed. */
  overview: StorageOverview | null;
  /** /api/settings result fetched once by the page; null is treated as "threshold unset". */
  settings: Settings | null;
  /** Per-dock 30-day trend keyed by dock_id; a null or missing value means insufficient data. */
  trendByDock: Record<string, StorageTrendPoint[] | null>;
  /** Shared-data state handed down by the page (Q2). */
  status: 'loading' | 'error' | 'ready';
  /** Called when the user clicks retry; the button is not rendered without it. */
  onRetry?: () => void;
  /** Called when the user clicks the "Trend" text link beside the 7-day growth. */
  onOpenTrend?: () => void;
  /** Called with the dock id when the user clicks "View repositories". */
  onViewDockRepos?: (dockId: string) => void;
}

// Red-team revision: the ", incl. sync cache and program data" note appears
// whenever either directory lives on this disk; when only one does, list that
// item alone by reusing its existing label (storageCacheSize / storageProgramData).
// The connector (", incl. " / "，含") is taken from the full key so the note
// stays correct in both languages without reading the language state.
function includesCacheAndDataNote(
  t: (key: TranslationKey) => string,
  includesCache: boolean,
  includesProgramData: boolean,
): string | null {
  if (includesCache && includesProgramData) return t('storageDiskIncludesCacheAndData');
  if (!includesCache && !includesProgramData) return null;
  const connector = t('storageDiskIncludesCacheAndData').replace(
    /sync cache and program data|同步缓存与程序数据/,
    '',
  );
  return `${connector}${includesCache ? t('storageCacheSize') : t('storageProgramData')}`;
}

function DiskRowBlock({
  row,
  index,
  t,
  settings,
  trendByDock,
  freshness,
  onOpenTrend,
  onViewDockRepos,
}: {
  row: DiskRow;
  index: number;
  t: (key: TranslationKey) => string;
  settings: Settings | null;
  trendByDock: Record<string, StorageTrendPoint[] | null>;
  freshness: Freshness;
  onOpenTrend?: () => void;
  onViewDockRepos?: (dockId: string) => void;
}) {
  const theme = useTheme();
  const capacityOk = row.space.total_bytes > 0;
  const belowThreshold = isBelowThreshold(
    row.space.available_bytes,
    settings?.disk_space_threshold_gb,
  );
  const freeColor = belowThreshold ? theme.palette.warning.main : theme.palette.custom.surface2;
  const includesNote = includesCacheAndDataNote(t, row.includesCache, row.includesProgramData);

  // Per-dock trend lookups; a missing or null entry means insufficient data.
  const dailyRates = row.docks.map((dockOnDisk) => {
    const trend = trendByDock[dockOnDisk.dock.dock_id];
    return trend ? (dailyGrowthRate(trend, 30)?.bytesPerDay ?? null) : null;
  });
  const sevenDayDeltas = row.docks.map((dockOnDisk) => {
    const trend = trendByDock[dockOnDisk.dock.dock_id];
    return trend ? (windowGrowth(trend, 7)?.bytes ?? null) : null;
  });

  const dailyRate = sumNullable(dailyRates);
  const sevenDayDelta = sumNullable(sevenDayDeltas);
  const forecast = forecastDiskFull(row.space.available_bytes, dailyRate);

  // Forecast shows three cases (red-team revision): insufficient trend data,
  // no growth, or an actual number of days. The unavailable-capacity case (C3)
  // always reads as insufficient, even when growth data exists.
  let daysText: string;
  let daysInsufficient: boolean;
  if (!capacityOk) {
    daysText = t('storageDataInsufficient');
    daysInsufficient = true;
  } else if (forecast.days !== null) {
    daysText = t('storageDaysUntilFull').replace('{days}', String(forecast.days));
    daysInsufficient = false;
  } else if (forecast.reason === 'noGrowth') {
    daysText = t('storageDiskNoGrowth');
    daysInsufficient = false;
  } else {
    daysText = t('storageDataInsufficient');
    daysInsufficient = true;
  }

  const growthInsufficient = !capacityOk || sevenDayDelta === null;
  const growthText = growthInsufficient
    ? t('storageDataInsufficient')
    : t('storageGrowthLastDays')
        .replace('{days}', '7')
        .replace('{delta}', signedSize(sevenDayDelta));

  return (
    <Box
      sx={{
        pt: index > 0 ? 1 : 0,
        borderTop: index > 0 ? `1px solid ${theme.palette.custom.borderSubtle}` : 'none',
      }}
    >
      {/* Title row: disk label, Used overline, used / total as h3, used percent. */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          columnGap: 1,
          rowGap: 0.5,
        }}
      >
        <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
          {row.label}
        </Typography>
        {capacityOk ? (
          <>
            <Typography variant="overline">{t('storageUsed')}</Typography>
            <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatSize(row.space.used_bytes)} / {formatSize(row.space.total_bytes)}
            </Typography>
            <Typography variant="body2">{pct1(row.usedPct) ?? ''}</Typography>
          </>
        ) : (
          <Typography variant="body2">{t('storageDiskUsageUnavailable')}</Typography>
        )}
      </Box>

      {/* Three-segment bar; not drawn when the capacity is unavailable (C3). */}
      {capacityOk && (
        <Box
          data-below-threshold={belowThreshold ? 'true' : undefined}
          sx={{ display: 'flex', height: 8, borderRadius: 99, overflow: 'hidden', mt: 1 }}
        >
          <Box
            data-testid="segment-repoharbor"
            sx={{
              width: `${(row.repoHarborBytes / row.space.total_bytes) * 100}%`,
              minWidth: row.repoHarborBytes > 0 ? 2 : 0,
              bgcolor: theme.palette.primary.main,
            }}
          />
          <Box
            data-testid="segment-other"
            sx={{
              width: `${(row.otherBytes / row.space.total_bytes) * 100}%`,
              minWidth: row.otherBytes > 0 ? 2 : 0,
              bgcolor: theme.palette.custom.surface3,
            }}
          />
          <Box
            data-testid="segment-free"
            sx={{
              width: `${(row.space.available_bytes / row.space.total_bytes) * 100}%`,
              minWidth: row.space.available_bytes > 0 ? 2 : 0,
              bgcolor: freeColor,
            }}
          />
        </Box>
      )}

      {/* Legend row: one LegendDot plus text per segment. */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          columnGap: 2,
          rowGap: 0.5,
          mt: 1,
        }}
      >
        <Typography variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
          <LegendDot color={theme.palette.primary.main} />
          {t('storageDiskRepoHarborUsage')}{' '}
          {capacityOk
            ? t('storageDiskRepoHarborOfDisk')
                .replace('{size}', formatSize(row.repoHarborBytes))
                .replace('{pct}', pct1(row.repoHarborPct) ?? '')
            : formatSize(row.repoHarborBytes)}
          {includesNote}
        </Typography>
        <Typography variant="body2" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
          <LegendDot color={theme.palette.custom.surface3} />
          {t('storageDiskOtherData')} {formatSize(row.otherBytes)}
        </Typography>
        {capacityOk && (
          <Typography
            variant="body2"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
          >
            <LegendDot color={freeColor} />
            {t('storageDiskFreeOfDisk')
              .replace('{size}', formatSize(row.space.available_bytes))
              .replace('{pct}', pct1(row.availablePct) ?? '')}
          </Typography>
        )}
      </Box>

      {/* Conclusion row: days until full · last 7 days growth (with the Trend link). */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'baseline',
          flexWrap: 'wrap',
          columnGap: 0.5,
          mt: 1,
        }}
      >
        <Typography
          variant={daysInsufficient ? 'caption' : 'body2'}
          color={daysInsufficient ? 'text.secondary' : undefined}
        >
          {daysText}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          ·
        </Typography>
        <Typography
          variant={growthInsufficient ? 'caption' : 'body2'}
          color={growthInsufficient ? 'text.secondary' : undefined}
        >
          {growthText}
        </Typography>
        {onOpenTrend !== undefined && !growthInsufficient && (
          <Button size="small" onClick={onOpenTrend} sx={{ p: 0, minWidth: 0 }}>
            {t('storageTabTrend')}
          </Button>
        )}
      </Box>

      {/* Freshness of the shared scan data, one line per disk row (C11). */}
      {freshness.kind === 'timed' && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {t('storageFreshnessScan').replace('{time}', freshness.takenAt)}
        </Typography>
      )}
      {freshness.kind === 'notScanned' && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          {t('storageFreshnessRealtime')}
        </Typography>
      )}

      {/* Dock sub-rows, indented 16px. */}
      <Box sx={{ mt: 1 }}>
        {row.docks.map((dockOnDisk) => {
          const { dock, syncItemsBytes, otherFilesBytes, pathBytes } = dockOnDisk;
          const syncKnown = syncItemsBytes !== null;
          const otherKnown = otherFilesBytes !== null;
          const showDiffHint =
            otherKnown && otherFilesBytes === 0 && syncKnown && syncItemsBytes > pathBytes;
          const syncItemsText = syncKnown
            ? t('storageDockSyncItems').replace('{size}', formatSize(syncItemsBytes))
            : t('storageDataInsufficient');
          const otherFilesText = otherKnown
            ? t('storageDockOtherFiles').replace('{size}', formatSize(otherFilesBytes))
            : t('storageDataInsufficient');
          return (
            <Box
              key={dock.dock_id}
              sx={{
                pl: 2,
                mt: 0.5,
                display: 'flex',
                alignItems: 'baseline',
                flexWrap: 'wrap',
                columnGap: 1,
                rowGap: 0.5,
              }}
            >
              <Typography variant="body2">
                {t('storageDockRow').replace('{name}', dock.dock_name)}
              </Typography>
              <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                {dock.root_path}
              </Typography>
              <Typography variant="body2">{syncItemsText}</Typography>
              {syncKnown && (
                <Typography variant="caption" color="text.secondary">
                  {t('storageFreshnessSyncMeasured')}
                </Typography>
              )}
              {showDiffHint ? (
                <Tooltip title={t('storageSizeDiffHint')}>
                  <Typography variant="body2">{otherFilesText}</Typography>
                </Tooltip>
              ) : (
                <Typography variant="body2">{otherFilesText}</Typography>
              )}
              {onViewDockRepos !== undefined && (
                <Button
                  size="small"
                  onClick={() => onViewDockRepos(dock.dock_id)}
                  sx={{ p: 0, minWidth: 0 }}
                >
                  {t('storageDockViewRepos')}
                </Button>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export function StorageDiskRows({
  t,
  diskUsage,
  stats,
  overview,
  settings,
  trendByDock,
  status,
  onRetry,
  onOpenTrend,
  onViewDockRepos,
}: StorageDiskRowsProps) {
  const layout = buildDiskLayout({ diskUsage, stats, overview });
  const freshness = diskScanFreshness(overview?.snapshot_taken_at);

  if (status === 'loading') {
    return (
      <Box role="status" aria-busy="true">
        <Skeleton variant="text" width="55%" />
        <Skeleton variant="rounded" height={8} sx={{ mt: 1 }} />
        <Skeleton variant="text" width="35%" sx={{ mt: 1 }} />
      </Box>
    );
  }

  if (status === 'error') {
    return (
      <Box>
        <Typography variant="body2" color="error">
          {t('storageOverviewLoadError')}
        </Typography>
        {onRetry !== undefined && (
          <Button size="small" onClick={onRetry} sx={{ p: 0, minWidth: 0 }}>
            {t('storageRetry')}
          </Button>
        )}
      </Box>
    );
  }

  if (layout === null) {
    return (
      <Box>
        <Typography variant="body2">{t('storageNoDocks')}</Typography>
        <Typography variant="caption" color="text.secondary">
          {t('storageNoDocksHint')}
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      {layout.dockDisks.map((row, index) => (
        <DiskRowBlock
          key={row.diskKey}
          row={row}
          index={index}
          t={t}
          settings={settings}
          trendByDock={trendByDock}
          freshness={freshness}
          onOpenTrend={onOpenTrend}
          onViewDockRepos={onViewDockRepos}
        />
      ))}
    </Box>
  );
}
