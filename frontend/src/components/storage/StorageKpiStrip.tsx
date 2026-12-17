// KPI strip of the storage overview (v2): eight equal-width metric cards
// derived from the data the page already fetched. The component is purely
// presentational — `buildStorageKpis` turns the shared payloads into display
// items and the strip only renders them.
import { Box, Card, CardContent, Tooltip as MuiTooltip, Typography } from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import type { ReactNode } from 'react';
import type {
  DiskUsage,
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
  forecastDiskFull,
  isBelowThreshold,
  pct1,
  signedSize,
  windowGrowth,
} from '../../utils/storageMetrics';

export type StorageKpiKey =
  | 'diskFree'
  | 'repoHarbor'
  | 'growth7d'
  | 'daysUntilFull'
  | 'cache'
  | 'syncItems'
  | 'programData'
  | 'counts';

export interface StorageKpiItem {
  key: StorageKpiKey;
  /** Short label at the top of the card. */
  label: string;
  /** Explanation shown behind the info icon next to the label. */
  labelHint?: string;
  /** Main number without its unit; null renders the unavailable placeholder. */
  value: string | null;
  /** Unit rendered smaller right after the number. */
  unit?: string;
  /** The single secondary line under the number. */
  secondary?: string;
  /** Paints the main number in the warning colour. */
  warning?: boolean;
  /** The main value is a short sentence instead of a number ("Not growing"). */
  muted?: boolean;
}

export interface StorageKpiInput {
  t: (key: TranslationKey) => string;
  /** /api/stats/storage; null while pending or failed. */
  stats: StorageStats | null;
  /** /api/stats/storage-overview; null while pending or failed. */
  overview: StorageOverview | null;
  /** /api/disk-usage; null while pending or failed. */
  diskUsage: DiskUsageResponse | null;
  /** /api/settings; null is treated as "threshold unset". */
  settings: Settings | null;
  /** Global 30-day trend of the scanned dock usage; null while unknown. */
  trend: StorageTrendPoint[] | null;
}

export interface StorageKpiStripProps {
  items: StorageKpiItem[];
  /** Text shown in place of a missing value. */
  placeholder?: string;
  /** Optional node rendered at the bottom-right of the card with the matching key. */
  actions?: Partial<Record<StorageKpiKey, ReactNode>>;
}

// Used share of a disk that counts as low when no disk space threshold is
// configured.
const DEFAULT_USED_LIMIT = 0.9;

/**
 * Whether a disk that holds a dock is low, by the test that paints the free
 * sector of the disk's donut in the warning colour: its free space is below
 * the configured threshold, or 90% of it is used without one.
 */
function isDiskLow(space: DiskUsage, thresholdGb: number | null | undefined): boolean {
  if (thresholdGb !== null && thresholdGb !== undefined && thresholdGb > 0) {
    return isBelowThreshold(space.available_bytes, thresholdGb);
  }
  return space.total_bytes > 0 && space.used_bytes / space.total_bytes > DEFAULT_USED_LIMIT;
}

/** Splits a formatted size ("195.3 GB", "+100.0 MB") into number and unit. */
export function splitSizeText(text: string): { value: string; unit: string } {
  const match = /^([+-]?[\d.,]+)\s*(.*)$/.exec(text);
  return match ? { value: match[1], unit: match[2] } : { value: text, unit: '' };
}

function sizeItem(bytes: number): Pick<StorageKpiItem, 'value' | 'unit'> {
  const { value, unit } = splitSizeText(formatSize(bytes));
  return unit ? { value, unit } : { value };
}

/**
 * Derives the eight KPI cards from the shared storage payloads. Data disks
 * are the disks holding the docks (T2 `buildDiskLayout`); when no dock disk
 * is known the overview's own disk figures are used as a fallback. A missing
 * number yields `value: null`, never an omitted card.
 */
export function buildStorageKpis({ t, stats, overview, diskUsage, settings, trend }: StorageKpiInput): StorageKpiItem[] {
  const layout = buildDiskLayout({ diskUsage, stats, overview });
  const diskRows = layout?.dockDisks ?? [];
  let diskTotal = diskRows.reduce((sum, row) => sum + row.space.total_bytes, 0);
  let diskUsed = diskRows.reduce((sum, row) => sum + row.space.used_bytes, 0);
  let diskFree = diskRows.reduce((sum, row) => sum + row.space.available_bytes, 0);
  if (diskTotal <= 0 && overview !== null && overview.disk_total_bytes > 0) {
    diskTotal = overview.disk_total_bytes;
    diskUsed = overview.disk_used_bytes;
    diskFree = overview.disk_available_bytes;
  }
  const capacityOk = diskTotal > 0;

  // 1. Data disk free: warning-coloured as soon as one of the disks that
  //    hold the docks is low (see `isDiskLow`), like its donut. The used
  //    share of the disks summed would hide a nearly full disk next to an
  //    empty one.
  const thresholdGb = settings?.disk_space_threshold_gb;
  const disksChecked: DiskUsage[] = diskRows.length > 0
    ? diskRows.map((row) => row.space)
    : capacityOk
      ? [{ total_bytes: diskTotal, used_bytes: diskUsed, available_bytes: diskFree }]
      : [];
  const diskFreeItem: StorageKpiItem = {
    key: 'diskFree',
    label: t('storageKpiDiskFree'),
    labelHint: t('storageKpiDiskFreeHint'),
    value: capacityOk ? sizeItem(diskFree).value : null,
    unit: capacityOk ? sizeItem(diskFree).unit : undefined,
    secondary: capacityOk
      ? t('storageKpiUsedOfTotal').replace('{used}', formatSize(diskUsed)).replace('{total}', formatSize(diskTotal))
      : undefined,
    warning: disksChecked.some((space) => isDiskLow(space, thresholdGb)),
  };

  // 2. RepoHarbor usage: the scanned size of every dock folder.
  const dockPathBytes = stats === null ? null : stats.docks.reduce((sum, dock) => sum + dock.dock_path_size.total_size, 0);
  const repoHarborItem: StorageKpiItem = {
    key: 'repoHarbor',
    label: t('storageDiskRepoHarborUsage'),
    labelHint: t('storageKpiRepoHarborHint'),
    value: dockPathBytes === null ? null : sizeItem(dockPathBytes).value,
    unit: dockPathBytes === null ? undefined : sizeItem(dockPathBytes).unit,
    secondary: dockPathBytes !== null && capacityOk
      ? t('storageKpiShareOfDataDisk').replace('{pct}', pct1(dockPathBytes / diskTotal) ?? '')
      : undefined,
  };

  // 3. Growth over the last 7 days of the trend (anchored on the latest
  //    snapshot date, like the per-disk rows before) and its daily average.
  const growth = trend === null ? null : windowGrowth(trend, 7);
  const growthItem: StorageKpiItem = {
    key: 'growth7d',
    label: t('storageKpiGrowth7d'),
    labelHint: t('storageKpiGrowth7dHint'),
    value: growth === null ? null : splitSizeText(signedSize(growth.bytes)).value,
    unit: growth === null ? undefined : splitSizeText(signedSize(growth.bytes)).unit,
    secondary: growth === null ? undefined : t('storageKpiPerDay').replace('{size}', signedSize(growth.perDay)),
  };

  // 4. Days until full: free space of the data disks over the 30-day daily
  //    growth rate; the short texts cover "not growing" and "not enough data".
  const rate = trend === null ? null : (dailyGrowthRate(trend, 30)?.bytesPerDay ?? null);
  const forecast = capacityOk ? forecastDiskFull(diskFree, rate) : null;
  let daysUntilFullItem: StorageKpiItem;
  if (forecast !== null && forecast.days !== null) {
    daysUntilFullItem = {
      key: 'daysUntilFull',
      label: t('storageKpiDaysUntilFull'),
      labelHint: t('storageKpiDaysUntilFullHint'),
      value: String(forecast.days),
      unit: t('storageKpiDaysUnit'),
    };
  } else {
    daysUntilFullItem = {
      key: 'daysUntilFull',
      label: t('storageKpiDaysUntilFull'),
      labelHint: t('storageKpiDaysUntilFullHint'),
      value: forecast !== null && forecast.reason === 'noGrowth' ? t('storageDiskNoGrowth') : t('storageDataInsufficient'),
      muted: true,
    };
  }

  // 5. Sync cache (reclaimable): the overview figure, the stats figure as a fallback.
  const cacheSize = overview?.cache_size ?? stats?.cache_size ?? null;
  const cacheItem: StorageKpiItem = {
    key: 'cache',
    label: t('storageKpiCache'),
    labelHint: t('storageCacheHint'),
    value: cacheSize === null ? null : sizeItem(cacheSize).value,
    unit: cacheSize === null ? undefined : sizeItem(cacheSize).unit,
  };

  // 6. Sync items: source + release, both measured at sync time.
  const syncItemsSize = stats === null ? null : stats.sync_items_size.source_size + stats.sync_items_size.release_size;
  const syncItemsItem: StorageKpiItem = {
    key: 'syncItems',
    label: t('storageKpiSyncItemsUsage'),
    labelHint: t('storageFreshnessSyncMeasured'),
    value: syncItemsSize === null ? null : sizeItem(syncItemsSize).value,
    unit: syncItemsSize === null ? undefined : sizeItem(syncItemsSize).unit,
    secondary: stats === null
      ? undefined
      : t('storageKpiSourceRelease')
          .replace('{source}', formatSize(stats.sync_items_size.source_size))
          .replace('{release}', formatSize(stats.sync_items_size.release_size)),
  };

  // 7. Program data.
  const programDataSize = overview?.program_data_size ?? null;
  const programDataItem: StorageKpiItem = {
    key: 'programData',
    label: t('storageProgramData'),
    labelHint: t('storageProgramDataHint'),
    value: programDataSize === null ? null : sizeItem(programDataSize).value,
    unit: programDataSize === null ? undefined : sizeItem(programDataSize).unit,
  };

  // 8. Repositories and sync items, with the dock count underneath.
  const countsItem: StorageKpiItem = {
    key: 'counts',
    label: t('storageKpiReposSyncItems'),
    value: stats === null ? null : `${stats.total_repos.toLocaleString('en-US')} · ${stats.total_sync_items.toLocaleString('en-US')}`,
    secondary: stats === null ? undefined : t('storageKpiDockCount').replace('{count}', String(stats.total_docks)),
  };

  return [
    diskFreeItem,
    repoHarborItem,
    growthItem,
    daysUntilFullItem,
    cacheItem,
    syncItemsItem,
    programDataItem,
    countsItem,
  ];
}

function KpiCard({ item, placeholder, action }: { item: StorageKpiItem; placeholder: string; action?: ReactNode }) {
  return (
    <Card
      data-testid={`storage-kpi-${item.key}`}
      data-warning={item.warning ? 'true' : undefined}
      sx={{ minWidth: 0, height: '100%' }}
    >
      <CardContent
        sx={{
          // 10px padding keeps an eight-card row (about 140px per card at
          // 1200px) wide enough for a label and its info icon on one line.
          p: 1.25,
          '&:last-child': { pb: 1.25 },
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          gap: 0.5,
          minWidth: 0,
        }}
      >
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minHeight: 20 }}
        >
          <Box component="span" sx={{ minWidth: 0 }}>
            {item.label}
          </Box>
          {item.labelHint && (
            <MuiTooltip title={item.labelHint}>
              <InfoOutlinedIcon sx={{ fontSize: 14, flexShrink: 0 }} />
            </MuiTooltip>
          )}
        </Typography>
        <Typography
          component="p"
          data-testid={`storage-kpi-${item.key}-value`}
          color={item.warning ? 'warning.main' : item.muted ? 'text.secondary' : 'text.primary'}
          sx={{
            fontSize: item.muted ? '0.875rem' : '1.375rem',
            fontWeight: item.muted ? 500 : 600,
            lineHeight: 1.2,
            letterSpacing: '-0.01em',
            fontVariantNumeric: 'tabular-nums',
            overflowWrap: 'anywhere',
            margin: 0,
          }}
        >
          {item.value ?? placeholder}
          {item.unit && (
            <Typography
              component="span"
              sx={{ fontSize: '0.8125rem', fontWeight: 500, ml: 0.5, color: 'text.secondary' }}
            >
              {item.unit}
            </Typography>
          )}
        </Typography>
        {item.secondary && (
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {item.secondary}
          </Typography>
        )}
        {action && <Box sx={{ mt: 'auto', alignSelf: 'flex-end', textAlign: 'right' }}>{action}</Box>}
      </CardContent>
    </Card>
  );
}

/**
 * One row of eight equal-width metric cards (4 × 2 from md up to lg, 2 × 4
 * below md). Every card keeps its slot even when its number is unknown.
 */
export function StorageKpiStrip({ items, placeholder = '—', actions }: StorageKpiStripProps) {
  return (
    <Box
      data-testid="storage-kpi-strip"
      sx={{
        display: 'grid',
        gap: 1.25,
        gridTemplateColumns: {
          xs: 'repeat(2, minmax(0, 1fr))',
          md: 'repeat(4, minmax(0, 1fr))',
          lg: 'repeat(8, minmax(0, 1fr))',
        },
      }}
    >
      {items.map((item) => (
        <KpiCard key={item.key} item={item} placeholder={placeholder} action={actions?.[item.key]} />
      ))}
    </Box>
  );
}
