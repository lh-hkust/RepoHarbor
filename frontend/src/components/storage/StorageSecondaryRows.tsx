import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Skeleton,
  Tooltip as MuiTooltip,
  Typography,
  useTheme,
} from '@mui/material';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import type {
  DiskUsageResponse,
  Settings,
  StorageByPlatformItem,
  StorageOverview,
} from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize, platformDisplayName } from '../../utils/format';
import { buildDiskLayout, pct1, pctInt } from '../../utils/storageMetrics';
import { StorageCacheActions } from './StorageCacheActions';

export interface StorageSecondaryRowsProps {
  t: (key: TranslationKey) => string;
  /** `/api/stats/storage-overview` result fetched by the page; `null` while loading or after a failure. */
  overview: StorageOverview | null;
  /** `/api/disk-usage` result fetched by the page; `null` while loading or after a failure. */
  diskUsage: DiskUsageResponse | null;
  /** `/api/settings` result fetched by the page; `null` is treated as "never cleaned". */
  settings: Settings | null;
  /** Shared-data status the page derives from the overview/disk-usage/settings requests. */
  status: 'loading' | 'error' | 'ready';
  /** Storage-by-platform distribution fetched by the page; `null` while loading or after a failure. */
  platforms: StorageByPlatformItem[] | null;
  platformsStatus: 'loading' | 'error' | 'ready';
  /** Re-fetches the shared data after the secondary/reclaimable rows' retry is clicked. */
  onRetry?: () => void;
  /** Re-fetches the platform distribution after the platform row's retry is clicked. */
  onPlatformsRetry?: () => void;
  /** Passed straight through to `StorageCacheActions` so the page can refresh overview and settings. */
  onCacheCleared?: (result: { freed_bytes: number; last_cache_cleanup: string }) => void;
  /** Controlled platform filter; when omitted the component keeps the selection internally. */
  platform?: string | null;
  /** Emitted when a platform chip is selected (`platform`) or deselected (`null`). */
  onPlatformChange?: (platform: string | null) => void;
}

function formatLastCleanup(value: string | null | undefined, neverLabel: string): string {
  if (value === null || value === undefined) return neverLabel;
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return value;
  return time.toLocaleString();
}

/**
 * The three secondary rows under the disk rows (T4c): the disk holding the
 * sync cache (a single text row, only when it differs from the dock disks),
 * the reclaimable row (cache size, last cleanup time and the confirmed
 * clear-cache action) and the platform line (one line for a single platform,
 * compact filter chips for several). The component is purely presentational:
 * all data and status arrive through props, and the page assembles the card
 * frame and the row order.
 */
export function StorageSecondaryRows({
  t,
  overview,
  diskUsage,
  settings,
  status,
  platforms,
  platformsStatus,
  onRetry,
  onPlatformsRetry,
  onCacheCleared,
  platform,
  onPlatformChange,
}: StorageSecondaryRowsProps) {
  const theme = useTheme();
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const effectivePlatform = platform !== undefined ? platform : selectedPlatform;

  // Disk attribution: the cache disk and the program-data disk come from T2's
  // layout builder, which also falls back to capacity triples when a path
  // cannot be recognized. No docks means no secondary row.
  const layout = buildDiskLayout({ diskUsage, stats: null, overview });
  const secondaryCacheDisk = layout?.secondaryCacheDisk ?? null;
  const programDataElsewhere = layout?.programDataElsewhere ?? null;

  const cacheSize = overview?.cache_size ?? null;
  const lastCleanup = settings?.last_cache_cleanup ?? null;
  const cacheTtlDays = settings?.cache_ttl_days ?? null;

  const handlePlatformClick = (item: string) => {
    if (effectivePlatform === item) {
      setSelectedPlatform(null);
      onPlatformChange?.(null);
    } else {
      setSelectedPlatform(item);
      onPlatformChange?.(item);
    }
  };

  const separator = { borderTop: 1, borderColor: 'custom.borderSubtle' } as const;

  let secondaryBlock;
  if (status === 'loading') {
    secondaryBlock = (
      <>
        <Box>
          <Skeleton width="45%" />
        </Box>
        <Box sx={separator}>
          <Skeleton width="60%" />
        </Box>
      </>
    );
  } else if (status === 'error') {
    secondaryBlock = (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('storageOverviewLoadError')}
        </Typography>
        {onRetry && (
          <Button variant="outlined" size="small" onClick={onRetry}>
            {t('storageRetry')}
          </Button>
        )}
      </Box>
    );
  } else {
    secondaryBlock = (
      <>
        {secondaryCacheDisk && (
          <Box>
            <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography component="span" variant="fontMono">
                {secondaryCacheDisk.label}
              </Typography>
              <Typography
                component="span"
                variant="body2"
                sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
              >
                {secondaryCacheDisk.includesProgramData
                  ? t('storageSecondaryDiskCache')
                  : t('storageSecondaryDiskCacheOnly')}
                <MuiTooltip title={t('storageProgramDataHint')}>
                  <InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.secondary' }} />
                </MuiTooltip>
              </Typography>
              <Typography component="span" variant="body2">
                {t('storageSecondaryDiskUsage')
                  .replace(
                    '{pct}',
                    pct1(
                      secondaryCacheDisk.space.total_bytes > 0
                        ? secondaryCacheDisk.space.used_bytes / secondaryCacheDisk.space.total_bytes
                        : 0,
                    ) ?? '',
                  )
                  .replace('{size}', formatSize(secondaryCacheDisk.space.available_bytes))}
              </Typography>
            </Typography>
            {programDataElsewhere && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                {t('storageProgramDataElsewhere').replace('{path}', programDataElsewhere)}
              </Typography>
            )}
          </Box>
        )}
        <Box sx={secondaryCacheDisk ? separator : undefined}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography variant="body2">{t('storageCacheSize')}</Typography>
            <Typography
              variant="body2"
              sx={{ display: 'flex', alignItems: 'center', gap: 0.5, fontVariantNumeric: 'tabular-nums' }}
            >
              {cacheSize == null ? t('storageStatsUnavailable') : formatSize(cacheSize)}
              <MuiTooltip title={t('storageCacheHint')}>
                <InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.secondary' }} />
              </MuiTooltip>
            </Typography>
            <Typography
              variant="body2"
              sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: 'text.secondary' }}
            >
              {t('lastCacheCleanup')}
              <MuiTooltip
                title={
                  cacheTtlDays
                    ? `${t('settingsHelpCacheTtlDays')} (${cacheTtlDays}d)`
                    : t('settingsHelpCacheTtlDays')
                }
              >
                <InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.secondary' }} />
              </MuiTooltip>
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {formatLastCleanup(lastCleanup, t('neverCleaned'))}
            </Typography>
            <StorageCacheActions t={t} cacheSize={cacheSize} onCleared={onCacheCleared} />
          </Box>
        </Box>
      </>
    );
  }

  let platformContent;
  if (platformsStatus === 'loading') {
    platformContent = <Skeleton width="40%" />;
  } else if (platformsStatus === 'error' || platforms === null) {
    platformContent = (
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="body2" color="text.secondary">
          {t('storagePlatformLoadError')}
        </Typography>
        {onPlatformsRetry && (
          <Button variant="outlined" size="small" onClick={onPlatformsRetry}>
            {t('storageRetry')}
          </Button>
        )}
      </Box>
    );
  } else if (platforms.length === 0) {
    platformContent = (
      <>
        <Typography variant="body2" color="text.secondary">
          {t('storageNoPlatformData')}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('storageNoPlatformDataHint')}
        </Typography>
      </>
    );
  } else if (platforms.length === 1) {
    platformContent = (
      <Typography variant="body2">
        {t('storagePlatformSingle').replace('{platform}', platformDisplayName(platforms[0].platform))}
      </Typography>
    );
  } else {
    const total = platforms.reduce((sum, item) => sum + item.total_size, 0);
    const sorted = [...platforms].sort((a, b) => b.total_size - a.total_size);
    platformContent = (
      <>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
          {sorted.map((item) => {
            const selected = effectivePlatform === item.platform;
            const label = t('storagePlatformChip')
              .replace('{platform}', platformDisplayName(item.platform))
              .replace('{size}', formatSize(item.total_size))
              .replace('{pct}', pctInt(total > 0 ? item.total_size / total : 0) ?? '');
            // The colors are spelled out in `sx` instead of `color="primary"`:
            // the global theme override of `MuiChip.colorPrimary` paints the
            // background of outlined chips in the accent color as well, which
            // put the accent-colored label on an accent-colored pill. The
            // unselected chip takes the theme's accent text color (the
            // readable text variant of the primary color in both color modes)
            // on a transparent background; the selected chip the primary color
            // with the contrast text color the theme pairs with it.
            return (
              <Chip
                key={item.platform}
                label={label}
                clickable
                variant={selected ? 'filled' : 'outlined'}
                aria-pressed={selected}
                onClick={() => handlePlatformClick(item.platform)}
                sx={(theme) => ({
                  bgcolor: selected ? theme.palette.primary.main : 'transparent',
                  color: selected ? theme.palette.primary.contrastText : theme.palette.custom.accentText,
                  borderColor: selected ? theme.palette.primary.main : theme.palette.custom.accentText,
                  '&:hover': { bgcolor: selected ? theme.palette.primary.main : theme.palette.action.hover },
                })}
              />
            );
          })}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
          {t('storagePlatformFilterHint')}
        </Typography>
      </>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: theme.spacing(1) }}>
      {secondaryBlock}
      <Box data-tour="storage-stats-platform" data-testid="platform-line" sx={separator}>
        <Typography variant="overline" color="text.secondary" sx={{ display: 'block' }}>
          {t('storagePlatformLineLabel')}
        </Typography>
        {platformContent}
      </Box>
    </Box>
  );
}
