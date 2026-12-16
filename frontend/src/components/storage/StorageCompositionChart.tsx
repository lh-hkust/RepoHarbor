// RepoHarbor usage breakdown of the storage overview (v2): a donut of the
// five parts that make up RepoHarbor's footprint — source, release, sync
// cache, program data and the other files inside the dock folders (scanned
// dock usage minus sync-item usage) — with a size / share legend beside it.
// Purely presentational: the payloads arrive through props.
import { Box, Button, Skeleton, Typography } from '@mui/material';
import { Cell, Pie, PieChart, Tooltip as RechartsTooltip } from 'recharts';
import type { ReactNode } from 'react';
import type { StorageOverview, StorageStats } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { pctInt } from '../../utils/storageMetrics';
import { useChartTheme } from '../../hooks/useChartTheme';
import { LegendDot } from '../shared';
import { StorageChartCard } from './StorageChartCard';

export interface StorageCompositionChartProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** /api/stats/storage result fetched once by the page; null while pending or failed. */
  stats: StorageStats | null;
  /** /api/stats/storage-overview result fetched once by the page; null while pending or failed. */
  overview: StorageOverview | null;
  /** State of the underlying requests handed down by the page. */
  status: 'loading' | 'error' | 'ready';
  /** Called when the user clicks retry; the button is not rendered without it. */
  onRetry?: () => void;
}

export type CompositionKey = 'source' | 'release' | 'cache' | 'programData' | 'otherFiles';

export interface CompositionPart {
  key: CompositionKey;
  label: string;
  bytes: number;
}

const DONUT_SIZE = 124;

/**
 * The five parts of the RepoHarbor footprint, in legend order. Parts whose
 * payload is unknown are left out; a part that is zero stays in the list so
 * the legend keeps a stable shape.
 */
export function buildCompositionParts(
  t: (key: TranslationKey) => string,
  stats: StorageStats | null,
  overview: StorageOverview | null,
): CompositionPart[] {
  const parts: CompositionPart[] = [];
  if (stats !== null) {
    parts.push({ key: 'source', label: t('storagePlatformSourceSize'), bytes: stats.sync_items_size.source_size });
    parts.push({ key: 'release', label: t('storagePlatformReleaseSize'), bytes: stats.sync_items_size.release_size });
  }
  const cacheSize = overview?.cache_size ?? stats?.cache_size ?? null;
  if (cacheSize !== null) parts.push({ key: 'cache', label: t('storageCacheShort'), bytes: cacheSize });
  if (overview !== null) parts.push({ key: 'programData', label: t('storageProgramData'), bytes: overview.program_data_size });
  if (stats !== null) {
    const scanned = stats.docks.reduce((sum, dock) => sum + dock.dock_path_size.total_size, 0);
    parts.push({ key: 'otherFiles', label: t('storageOtherFilesShort'), bytes: Math.max(scanned - stats.sync_items_size.total, 0) });
  }
  return parts;
}

/**
 * RepoHarbor usage breakdown: a donut of source / release / cache / program
 * data / other files with the total in the centre and one legend line per
 * part (label, size, share). Purely presentational.
 */
export function StorageCompositionChart({ t, stats, overview, status, onRetry }: StorageCompositionChartProps) {
  const chartTheme = useChartTheme();
  const parts = buildCompositionParts(t, stats, overview);
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  // A part takes the colour of its own key, so a missing or zero part never
  // shifts the colours of the parts after it.
  const data = parts
    .map((part) => ({ ...part, fill: chartTheme.series[part.key] }))
    .filter((part) => part.bytes > 0);

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <Box role="status" aria-busy="true" sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
        <Skeleton variant="circular" width={DONUT_SIZE} height={DONUT_SIZE} />
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} variant="text" width={`${80 - i * 10}%`} />
          ))}
        </Box>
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
  } else if (data.length === 0) {
    body = (
      <Typography variant="body2" color="text.secondary">
        {t('storageDataInsufficient')}
      </Typography>
    );
  } else {
    body = (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flex: 1, minWidth: 0 }}>
        <Box sx={{ position: 'relative', width: DONUT_SIZE, height: DONUT_SIZE, flexShrink: 0 }}>
          <PieChart width={DONUT_SIZE} height={DONUT_SIZE} margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
            <Pie
              data={data}
              dataKey="bytes"
              nameKey="label"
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
              {data.map((part) => (
                <Cell key={part.key} fill={part.fill} />
              ))}
            </Pie>
            <RechartsTooltip
              formatter={(value, name) => [formatSize(Number(Array.isArray(value) ? value[0] : value)), String(name)]}
            />
          </PieChart>
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              pointerEvents: 'none',
              px: 1.5,
              textAlign: 'center',
            }}
          >
            <Typography component="span" sx={{ fontSize: '0.875rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
              {formatSize(total)}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }} data-testid="storage-composition-legend">
          {parts.map((part) => (
            <Box key={part.key} data-part={part.key} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
              <LegendDot color={chartTheme.series[part.key]} />
              <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0 }}>
                {part.label}
              </Typography>
              <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {formatSize(part.bytes)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ width: 40, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {pctInt(total > 0 ? part.bytes / total : null) ?? t('storageStatsUnavailable')}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    );
  }

  return (
    <StorageChartCard heading={t('storageCompositionTitle')} data-testid="storage-composition-card">
      {body}
    </StorageChartCard>
  );
}
