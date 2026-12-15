// Platform distribution of the storage overview (v2): a donut of the
// storage taken per hosting platform with one legend line per platform
// (name, size, share). A single platform is drawn as a full circle labelled
// with its name. When the page passes a platform filter, the legend lines
// toggle it, so the chart keeps the filter role of the former platform
// chips. Purely presentational: the distribution arrives through props.
import { Box, Button, ButtonBase, Skeleton, Typography } from '@mui/material';
import { Cell, Pie, PieChart, Tooltip as RechartsTooltip } from 'recharts';
import type { ReactNode } from 'react';
import type { StorageByPlatformItem } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize, platformDisplayName } from '../../utils/format';
import { pctInt } from '../../utils/storageMetrics';
import { useChartTheme } from '../../hooks/useChartTheme';
import { StorageChartCard } from './StorageChartCard';
import type { StorageBlockStatus } from './StorageChartCard';

export interface StoragePlatformChartProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** /api/stats/storage-by-platform result fetched by the page; null while pending or failed. */
  platforms: StorageByPlatformItem[] | null;
  /** State of the platform request handed down by the page. */
  status: StorageBlockStatus;
  /** Retries the platform request; the button is not rendered without it. */
  onRetry?: () => void;
  /** Controlled platform filter (null = every platform). */
  platform?: string | null;
  /** Toggles the platform filter; legend lines are clickable only when it is given. */
  onPlatformChange?: (platform: string | null) => void;
}

const DONUT_SIZE = 108;

export interface PlatformSlice {
  key: string;
  label: string;
  bytes: number;
  share: string;
}

/** Legend rows of the platform donut, largest platform first. */
export function toPlatformSlices(
  t: (key: TranslationKey) => string,
  platforms: StorageByPlatformItem[],
): PlatformSlice[] {
  const total = platforms.reduce((sum, item) => sum + item.total_size, 0);
  return [...platforms]
    .sort((a, b) => b.total_size - a.total_size)
    .map((item) => ({
      key: item.platform,
      label: platformDisplayName(item.platform),
      bytes: item.total_size,
      share: pctInt(total > 0 ? item.total_size / total : null) ?? t('storageStatsUnavailable'),
    }));
}

/**
 * Platform distribution donut with a clickable legend (one line per
 * platform: name, size, share). A single platform is a full circle that
 * carries the platform name in its centre. Purely presentational.
 */
export function StoragePlatformChart({
  t,
  platforms,
  status,
  onRetry,
  platform = null,
  onPlatformChange,
}: StoragePlatformChartProps) {
  const chartTheme = useChartTheme();
  const slices = platforms === null ? [] : toPlatformSlices(t, platforms);
  const data = slices
    .map((slice, index) => ({ ...slice, fill: chartTheme.colors[index % chartTheme.colors.length] }))
    .filter((slice) => slice.bytes > 0);
  const total = slices.reduce((sum, slice) => sum + slice.bytes, 0);
  const single = slices.length === 1 ? slices[0] : null;

  let body: ReactNode;
  if (status === 'loading') {
    body = (
      <Box role="status" aria-busy="true" sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
        <Skeleton variant="circular" width={DONUT_SIZE} height={DONUT_SIZE} />
        <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 0.75 }}>
          <Skeleton variant="text" width="70%" />
          <Skeleton variant="text" width="55%" />
        </Box>
      </Box>
    );
  } else if (status === 'error' || platforms === null) {
    body = (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('storagePlatformLoadError')}
        </Typography>
        {onRetry !== undefined && (
          <Button size="small" variant="outlined" onClick={onRetry}>
            {t('storageRetry')}
          </Button>
        )}
      </Box>
    );
  } else if (slices.length === 0) {
    body = (
      <Box>
        <Typography variant="body2" color="text.secondary">
          {t('storageNoPlatformData')}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('storageNoPlatformDataHint')}
        </Typography>
      </Box>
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
              innerRadius="66%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              paddingAngle={data.length > 1 ? 2 : 0}
              stroke="none"
              isAnimationActive={false}
            >
              {data.map((slice) => (
                <Cell key={slice.key} fill={slice.fill} />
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
            {/* A single platform names itself; several platforms show their total. */}
            <Typography
              component="span"
              noWrap
              sx={single
                ? { fontSize: '0.75rem', fontWeight: 600, maxWidth: '100%' }
                : { fontSize: '0.875rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
            >
              {single ? single.label : formatSize(total)}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="storage-platform-legend">
          {slices.map((slice, index) => {
            const selected = platform !== null && platform === slice.key;
            const color = chartTheme.colors[index % chartTheme.colors.length];
            const row = (
              <>
                <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: color, flexShrink: 0 }} />
                <Typography variant="caption" noWrap sx={{ flex: 1, minWidth: 0, fontWeight: selected ? 600 : 400 }}>
                  {slice.label}
                </Typography>
                <Typography variant="caption" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                  {formatSize(slice.bytes)}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ width: 36, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {slice.share}
                </Typography>
              </>
            );
            const rowSx = {
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              minWidth: 0,
              px: 0.75,
              borderRadius: 1,
              ...(onPlatformChange !== undefined && {
                cursor: 'pointer',
                bgcolor: selected ? 'action.selected' : undefined,
                '&:hover': { bgcolor: 'action.hover' },
              }),
            };
            return onPlatformChange === undefined ? (
              <Box key={slice.key} data-platform={slice.key} sx={rowSx}>
                {row}
              </Box>
            ) : (
              <ButtonBase
                key={slice.key}
                data-platform={slice.key}
                aria-pressed={selected}
                onClick={() => onPlatformChange(selected ? null : slice.key)}
                sx={rowSx}
              >
                {row}
              </ButtonBase>
            );
          })}
        </Box>
      </Box>
    );
  }

  return (
    <StorageChartCard
      heading={t('storagePlatformTitle')}
      data-tour="storage-stats-platform"
      data-testid="storage-platform-card"
      caption={
        // One legend line at most: how the legend filters the ranking.
        slices.length > 1 && onPlatformChange !== undefined && status === 'ready' ? (
          <Typography variant="caption" color="text.secondary">
            {t('storagePlatformFilterHint')}
          </Typography>
        ) : single !== null ? (
          <Typography variant="caption" color="text.secondary">
            {t('storagePlatformSingle').replace('{platform}', single.label)}
          </Typography>
        ) : undefined
      }
    >
      {body}
    </StorageChartCard>
  );
}
