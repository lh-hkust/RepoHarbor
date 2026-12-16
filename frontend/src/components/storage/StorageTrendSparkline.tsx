// 30-day trend sparkline of the storage overview (v2): a mini area chart of
// the scanned dock usage over the last 30 days. Days without a snapshot
// carry no point, but the line is drawn across them (connectNulls) so the
// curve never breaks. Purely presentational: the trend arrives through props.
import { useId } from 'react';
import type { ReactNode } from 'react';
import { Box, Button, Skeleton, Typography } from '@mui/material';
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { StorageTrendPoint } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { fillDateGaps } from '../../utils/storageMetrics';
import { useChartTheme } from '../../hooks/useChartTheme';
import { StorageChartCard } from './StorageChartCard';

export interface StorageTrendSparklineProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** Global 30-day trend (/api/stats/storage-trend?days=30); null while pending or unknown. */
  trend: StorageTrendPoint[] | null;
  /** State of the trend request handed down by the page. */
  status?: 'loading' | 'error' | 'ready';
  /** Opens the trend tab; the button is not rendered without it. */
  onOpenTrend?: () => void;
}

export interface SparklineRow {
  date: string;
  /** Scanned dock usage in bytes; null on a day without a snapshot. */
  size: number | null;
}

/** Chart rows for the sparkline: every calendar day of the range, null where no snapshot exists. */
export function toSparklineRows(trend: StorageTrendPoint[]): SparklineRow[] {
  return fillDateGaps(trend).map(({ date, point }) => ({
    date,
    size: point === null ? null : point.total_dock_path_size,
  }));
}

function shortDate(date: string): string {
  return date.length === 10 ? date.slice(5) : date;
}

/**
 * Mini area chart of the scanned dock usage over the last 30 days, with a
 * "View trend" entry that switches to the trend tab. Purely presentational.
 */
export function StorageTrendSparkline({ t, trend, status = 'ready', onOpenTrend }: StorageTrendSparklineProps) {
  const chartTheme = useChartTheme();
  const gradientId = useId();
  const rows = trend === null ? [] : toSparklineRows(trend);
  const measured = rows.filter((row) => row.size !== null);
  const latest = measured.length > 0 ? measured[measured.length - 1] : null;
  // The scanned dock usage is RepoHarbor's data as a whole, so the line takes
  // the primary colour like the "RepoHarbor usage" sector of the disk donut.
  const color = chartTheme.series.total;

  let body: ReactNode;
  if (status === 'loading') {
    body = <Skeleton role="status" aria-busy="true" variant="rounded" height={132} sx={{ flex: 1 }} />;
  } else if (latest === null) {
    body = (
      <Typography variant="body2" color="text.secondary" sx={{ flex: 1, display: 'flex', alignItems: 'center' }}>
        {status === 'error' ? t('storageTrendLoadError') : t('storageNoTrendData')}
      </Typography>
    );
  } else {
    body = (
      <>
        {/* One caption line: the latest value and the date it was collected through. */}
        <Typography variant="caption" color="text.secondary" noWrap sx={{ fontVariantNumeric: 'tabular-nums' }}>
          <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>
            {formatSize(latest.size as number)}
          </Box>
          {' · '}
          {t('storageTrendCollectedThrough').replace('{date}', latest.date)}
        </Typography>
        <ResponsiveContainer width="100%" height={112}>
          <AreaChart data={rows} margin={{ top: 6, right: 8, bottom: 0, left: 8 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={color} stopOpacity={0.8} />
                <stop offset="95%" stopColor={color} stopOpacity={0.1} />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="date"
              stroke={chartTheme.axisColor}
              tick={{ fill: chartTheme.textColor, fontSize: 11 }}
              tickFormatter={shortDate}
              minTickGap={40}
              tickLine={false}
            />
            {/* The y axis is hidden: the sparkline shows the shape, the tooltip the values. */}
            <YAxis hide domain={['dataMin', 'dataMax']} />
            <RechartsTooltip
              formatter={(value) => [value === null || value === undefined ? t('storageStatsUnavailable') : formatSize(Number(value)), t('storageDockPathSize')]}
              labelFormatter={(label) => String(label)}
              contentStyle={{
                background: chartTheme.surface3,
                border: 'none',
                borderRadius: 4,
                color: chartTheme.textColor,
              }}
            />
            <Area
              type="monotone"
              dataKey="size"
              stroke={color}
              fill={`url(#${gradientId})`}
              strokeWidth={2}
              connectNulls
              dot={false}
              activeDot={{ r: 3 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </>
    );
  }

  return (
    <StorageChartCard
      heading={t('storageTrend30dTitle')}
      data-testid="storage-trend-sparkline-card"
      titleAction={
        onOpenTrend !== undefined && (
          <Button size="small" onClick={onOpenTrend} sx={{ p: 0, minWidth: 0 }}>
            {t('storageViewTrend')}
          </Button>
        )
      }
    >
      {body}
    </StorageChartCard>
  );
}
