// Disk usage donuts of the storage overview (v2): one donut per disk that
// holds a dock, plus a smaller one for the disk holding the sync cache (and
// program data) when that is a different disk. Every sector is one of
// RepoHarbor usage / other data / free space; the centre shows the used
// share. Program data on a disk that holds neither gets no donut (the
// interface has no capacity for it) but a line under the legend. Purely
// presentational: the payloads arrive through props and the disk
// attribution comes from the shared `buildDiskLayout` derivation.
import { Box, Button, Skeleton, Typography, useTheme } from '@mui/material';
import { Cell, Pie, PieChart, Tooltip as RechartsTooltip } from 'recharts';
import type { ReactNode } from 'react';
import type {
  DiskUsageResponse,
  Settings,
  StorageOverview,
  StorageStats,
} from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { buildDiskLayout, isBelowThreshold } from '../../utils/storageMetrics';
import type { DiskRow } from '../../utils/storageMetrics';
import { LegendDot } from '../shared';
import { StorageChartCard } from './StorageChartCard';

export interface StorageDiskDonutProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** /api/disk-usage result fetched once by the page; null while pending or failed. */
  diskUsage: DiskUsageResponse | null;
  /** /api/stats/storage result fetched once by the page; null while pending or failed. */
  stats: StorageStats | null;
  /** /api/stats/storage-overview result fetched once by the page; null while pending or failed. */
  overview: StorageOverview | null;
  /** /api/settings result fetched once by the page; null is treated as "threshold unset". */
  settings: Settings | null;
  /** State of the disk-usage request handed down by the page. */
  status: 'loading' | 'error' | 'ready';
  /** Called when the user clicks retry; the button is not rendered without it. */
  onRetry?: () => void;
}

type SectorKey = 'repoHarbor' | 'other' | 'free';

interface Sector {
  key: SectorKey;
  bytes: number;
  fill: string;
}

interface DonutSpec {
  label: string;
  /** Caption under the donut (the long "disk for sync cache" text for the secondary disk). */
  caption?: string;
  size: number;
  total: number;
  repoHarborBytes: number;
  otherBytes: number;
  freeBytes: number;
  usedPct: number;
  freeColor: string;
}

function pctText(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function sectorsOf(spec: DonutSpec, colors: Record<Exclude<SectorKey, 'free'>, string>): Sector[] {
  const sectors: Sector[] = [
    { key: 'repoHarbor', bytes: spec.repoHarborBytes, fill: colors.repoHarbor },
    { key: 'other', bytes: spec.otherBytes, fill: colors.other },
    { key: 'free', bytes: spec.freeBytes, fill: spec.freeColor },
  ];
  return sectors.filter((sector) => sector.bytes > 0);
}

function Donut({
  spec,
  t,
  colors,
}: {
  spec: DonutSpec;
  t: (key: TranslationKey) => string;
  colors: Record<Exclude<SectorKey, 'free'>, string>;
}) {
  const capacityOk = spec.total > 0;
  const data = capacityOk ? sectorsOf(spec, colors) : [];
  const sectorLabels: Record<SectorKey, string> = {
    repoHarbor: t('storageDiskRepoHarborUsage'),
    other: t('storageDiskOtherData'),
    free: t('storageDiskFreeShort'),
  };
  return (
    <Box
      data-testid="storage-disk-donut"
      data-disk={spec.label}
      sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.5, width: spec.size + 48 }}
    >
      <Box sx={{ position: 'relative', width: spec.size, height: spec.size }}>
        {capacityOk ? (
          <PieChart width={spec.size} height={spec.size} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
            <Pie
              data={data}
              dataKey="bytes"
              nameKey="key"
              cx="50%"
              cy="50%"
              innerRadius="70%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              paddingAngle={data.length > 1 ? 1.5 : 0}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((sector) => (
                <Cell key={sector.key} fill={sector.fill} />
              ))}
            </Pie>
            <RechartsTooltip
              formatter={(value, name) => [
                formatSize(Number(Array.isArray(value) ? value[0] : value)),
                sectorLabels[name as SectorKey] ?? String(name),
              ]}
            />
          </PieChart>
        ) : (
          <Box
            sx={{
              width: '100%',
              height: '100%',
              borderRadius: '50%',
              border: '2px dashed',
              borderColor: 'divider',
            }}
          />
        )}
        {/* Centre label: the used share of the disk (the em dash when the capacity is unknown). */}
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'none',
          }}
        >
          <Typography
            component="span"
            sx={{ fontSize: spec.size >= 100 ? '1rem' : '0.8125rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums', lineHeight: 1.2 }}
          >
            {capacityOk ? pctText(spec.usedPct) : t('storageStatsUnavailable')}
          </Typography>
          <Typography component="span" variant="caption" color="text.secondary" sx={{ lineHeight: 1.2 }}>
            {t('storageUsed')}
          </Typography>
        </Box>
      </Box>
      <Typography variant="caption" component="div" sx={{ fontFamily: 'monospace', textAlign: 'center' }} noWrap>
        {spec.label}
      </Typography>
      {spec.caption && (
        <Typography variant="caption" component="div" color="text.secondary" sx={{ textAlign: 'center' }} noWrap>
          {spec.caption}
        </Typography>
      )}
    </Box>
  );
}

/**
 * Builds the donut specs (dock disks first, then the smaller cache disk)
 * from the shared layout; null when no dock disk is known.
 */
export function buildDiskDonutSpecs(
  layout: ReturnType<typeof buildDiskLayout>,
  t: (key: TranslationKey) => string,
  overview: StorageOverview | null,
  settings: Settings | null,
  theme: { warning: string; divider: string },
): DonutSpec[] | null {
  if (layout === null) return null;
  const specs: DonutSpec[] = [];
  const rowSpec = (row: DiskRow): DonutSpec => {
    const below = isBelowThreshold(row.space.available_bytes, settings?.disk_space_threshold_gb);
    return {
      label: row.label,
      size: 112,
      total: row.space.total_bytes,
      repoHarborBytes: row.repoHarborBytes,
      otherBytes: row.otherBytes,
      freeBytes: row.space.available_bytes,
      usedPct: row.usedPct,
      freeColor: below ? theme.warning : theme.divider,
    };
  };
  for (const row of layout.dockDisks) specs.push(rowSpec(row));
  const secondary = layout.secondaryCacheDisk;
  if (secondary) {
    const cacheSize = overview?.cache_size ?? 0;
    const programDataSize = overview?.program_data_size ?? 0;
    const repoHarborBytes = cacheSize + (secondary.includesProgramData ? programDataSize : 0);
    const total = secondary.space.total_bytes;
    const below = isBelowThreshold(secondary.space.available_bytes, settings?.disk_space_threshold_gb);
    specs.push({
      label: secondary.label,
      caption: secondary.includesProgramData ? t('storageSecondaryDiskCache') : t('storageSecondaryDiskCacheOnly'),
      size: 80,
      total,
      repoHarborBytes,
      otherBytes: Math.max(total - repoHarborBytes - secondary.space.available_bytes, 0),
      freeBytes: secondary.space.available_bytes,
      usedPct: total > 0 ? secondary.space.used_bytes / total : 0,
      freeColor: below ? theme.warning : theme.divider,
    });
  }
  return specs;
}

/**
 * Disk usage block: a donut per data disk (RepoHarbor usage, other data and
 * free space as sectors, the used share in the centre, sector sizes on
 * hover) and one shared legend line. Purely presentational.
 */
export function StorageDiskDonut({ t, diskUsage, stats, overview, settings, status, onRetry }: StorageDiskDonutProps) {
  const theme = useTheme();
  const layout = buildDiskLayout({ diskUsage, stats, overview });
  const specs = buildDiskDonutSpecs(layout, t, overview, settings, {
    warning: theme.palette.warning.main,
    divider: theme.palette.divider,
  });

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <Box role="status" aria-busy="true" sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
        <Skeleton variant="circular" width={112} height={112} />
        <Skeleton variant="circular" width={112} height={112} />
      </Box>
    );
  } else if (status === 'error') {
    body = (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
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
  } else if (specs === null) {
    body = (
      <Box>
        <Typography variant="body2">{t('storageNoDocks')}</Typography>
        <Typography variant="caption" color="text.secondary">
          {t('storageNoDocksHint')}
        </Typography>
      </Box>
    );
  } else {
    body = (
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 2, flex: 1 }}>
        {specs.map((spec) => (
          <Donut
            key={spec.label}
            spec={spec}
            t={t}
            colors={{ repoHarbor: theme.palette.primary.main, other: theme.palette.text.disabled }}
          />
        ))}
      </Box>
    );
  }

  const freeColor = specs?.some((spec) => spec.freeColor === theme.palette.warning.main)
    ? theme.palette.warning.main
    : theme.palette.divider;
  // The interface reports no capacity for a disk that holds only the program
  // data, so none is drawn for it: a line at the bottom of the card names it.
  const programDataElsewhere = status === 'ready' ? (layout?.programDataElsewhere ?? null) : null;

  return (
    <StorageChartCard heading={t('storageDiskUsageTitle')} data-testid="storage-disk-donut-card">
      {body}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.5, mt: 'auto' }}>
        <LegendLine color={theme.palette.primary.main} label={t('storageDiskRepoHarborUsage')} />
        <LegendLine color={theme.palette.text.disabled} label={t('storageDiskOtherData')} />
        <LegendLine color={freeColor} label={t('storageDiskFreeShort')} />
      </Box>
      {programDataElsewhere !== null && (
        <Typography
          variant="caption"
          component="div"
          color="text.secondary"
          data-testid="storage-program-data-elsewhere"
          sx={{ textAlign: 'center' }}
        >
          {t('storageProgramDataElsewhere').replace('{size}', formatSize(overview?.program_data_size ?? 0))}
        </Typography>
      )}
    </StorageChartCard>
  );
}

function LegendLine({ color, label }: { color: string; label: string }) {
  return (
    <Typography variant="caption" color="text.secondary" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
      <LegendDot color={color} />
      {label}
    </Typography>
  );
}
