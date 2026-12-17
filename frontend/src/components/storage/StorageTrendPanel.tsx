import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import type { XAxisTickContentProps } from 'recharts';
import {
  Alert, Box, Button, ButtonBase, Card, CardContent, CircularProgress, MenuItem,
  Select, Skeleton, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { SectionHeader, LegendDot } from '../shared';
import { useChartTheme } from '../../hooks/useChartTheme';
import type { ChartTheme } from '../../hooks/useChartTheme';
import { formatSize } from '../../utils/format';
import { fillDateGaps, pctInt, rangeGrowth, signedInt, signedSize } from '../../utils/storageMetrics';
import type { TrendField } from '../../utils/storageMetrics';
import { api } from '../../api';
import type { DockStorageStats, StorageTrendPoint } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { logger } from '../../utils/logger';

type TrendScope = 'global' | 'dock';

/** "All" range: request all available history explicitly (data contract section 4). */
const ALL_DAYS = 3650;

/** Anomaly hints shown before the "View All" toggle takes over. */
const ANOMALY_HINT_LIMIT = 3;

function getChartTooltipStyle(theme: ChartTheme) {
  return {
    background: theme.surface3,
    border: 'none',
    borderRadius: 4,
    color: theme.textColor,
  } as const;
}

export interface StorageTrendPanelProps {
  /** Translation function; the component never reads the language state directly. */
  t: (key: TranslationKey) => string;
  /** Docks for the "by dock" scope selector. */
  docks: DockStorageStats[];
  /** Already-fetched 30-day global data; when non-empty the first mount skips the fetch. */
  initialData?: StorageTrendPoint[];
  /** When the value changes, refetch with the current range and scope. */
  refreshKey?: number | string;
}

/** One chart row: every trend field is null on days without a snapshot. */
export type TrendChartRow = { date: string; anomaly: boolean } & Record<TrendField, number | null>;

/** Maps gap-filled rows (T2 `fillDateGaps` output) to the chart row shape. */
export function toTrendChartRows(
  rows: Array<{ date: string; point: StorageTrendPoint | null }>,
): TrendChartRow[] {
  return rows.map(({ date, point }) => ({
    date,
    anomaly: point?.anomaly ?? false,
    total_dock_path_size: point?.total_dock_path_size ?? null,
    total_sync_items_size: point?.total_sync_items_size ?? null,
    total_source_size: point?.total_source_size ?? null,
    total_release_size: point?.total_release_size ?? null,
    total_files_count: point?.total_files_count ?? null,
    total_sync_items_count: point?.total_sync_items_count ?? null,
  }));
}

export function StorageTrendPanel({
  t, docks, initialData, refreshKey,
}: StorageTrendPanelProps) {
  const chartTheme = useChartTheme();
  const uid = useId().replace(/:/g, '_');
  const tableRef = useRef<HTMLDivElement>(null);
  // ids of the two regions the toggle buttons control through aria-controls.
  const anomalyHintsId = `${uid}-anomaly-hints`;
  const dailyDetailId = `${uid}-daily-detail`;
  // Date of the daily detail row a hint click has to scroll to once the
  // (possibly collapsed) table is mounted; null when nothing is pending.
  const pendingScrollDate = useRef<string | null>(null);

  const [trendData, setTrendData] = useState<StorageTrendPoint[]>(initialData ?? []);
  const [range, setRange] = useState<number>(30);
  const [scope, setScope] = useState<TrendScope>('global');
  const [selectedDockId, setSelectedDockId] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [highlightDate, setHighlightDate] = useState<string | null>(null);
  // Bumped on every hint click so that a repeat click on the same hint — which
  // changes neither the highlighted date nor the expanded flag — runs the
  // scroll effect again.
  const [highlightClicks, setHighlightClicks] = useState(0);
  const [showAllAnomalyHints, setShowAllAnomalyHints] = useState(false);
  const [detailExpanded, setDetailExpanded] = useState(false);

  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const previousRefreshKey = useRef(refreshKey);

  const fetchTrend = useCallback(async (days?: number, dockId?: string) => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageTrend(days, dockId);
      setTrendData(data);
      setError(false);
    } catch (e) {
      logger.warn('storage stats: trend fetch failed:', e);
      setTrendData([]);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    const dockId = scope === 'dock' ? selectedDockId : undefined;
    void fetchTrend(range, dockId);
  }, [range, scope, selectedDockId, fetchTrend]);

  useEffect(() => {
    if (previousRefreshKey.current === refreshKey) return;
    previousRefreshKey.current = refreshKey;
    const dockId = scope === 'dock' ? selectedDockId : undefined;
    void fetchTrend(range, dockId);
  }, [refreshKey, range, scope, selectedDockId, fetchTrend]);

  const ranges: { label: TranslationKey; value: number }[] = [
    { label: 'storageTrendRange7d', value: 7 },
    { label: 'storageTrendRange30d', value: 30 },
    { label: 'storageTrendRange90d', value: 90 },
    { label: 'storageTrendRangeAll', value: ALL_DAYS },
  ];

  // Every line takes the colour of its role (see ChartSeriesKey): the same
  // category has the same colour here as in the usage breakdown donut.
  const sizeSeries = [
    { key: 'total_dock_path_size' as TrendField, label: t('storageDockPathSize'), color: chartTheme.series.total, gradientId: `${uid}-colorDockPath` },
    { key: 'total_source_size' as TrendField, label: t('sourceSize'), color: chartTheme.series.source, gradientId: `${uid}-colorSource` },
    { key: 'total_release_size' as TrendField, label: t('releaseSize'), color: chartTheme.series.release, gradientId: `${uid}-colorRelease` },
  ];

  const countSeries = [
    { key: 'total_files_count' as TrendField, label: t('storageFiles'), color: chartTheme.series.files, gradientId: `${uid}-colorFilesCount` },
    { key: 'total_sync_items_count' as TrendField, label: t('storageSyncItemsCount'), color: chartTheme.series.syncItems, gradientId: `${uid}-colorSyncItemsCount` },
  ];

  const filledRows = useMemo(() => fillDateGaps(trendData), [trendData]);
  const chartRows = useMemo(() => toTrendChartRows(filledRows), [filledRows]);
  const gapCount = useMemo(() => filledRows.filter((row) => row.point === null).length, [filledRows]);
  // The daily detail lists snapshot days only; the chart carries the gaps.
  const detailRows = useMemo(
    () => filledRows.filter((row): row is { date: string; point: StorageTrendPoint } => row.point !== null),
    [filledRows],
  );
  const sizeGrowth = rangeGrowth(trendData, 'total_dock_path_size');
  const fileGrowth = rangeGrowth(trendData, 'total_files_count');
  const summaryReady = sizeGrowth !== null && fileGrowth !== null;

  const latestDate = useMemo(() => {
    let latest: string | null = null;
    for (const point of trendData) {
      if (latest === null || point.date > latest) latest = point.date;
    }
    return latest;
  }, [trendData]);

  const isFetching = loading || refreshing;
  const hasData = trendData.length > 0;
  const showSkeleton = loading && !hasData && !error;
  const showEmpty = !hasData && !loading && !error;

  // Anomaly hints: one per anomaly point, all under the size chart (Q7); the
  // delta is measured against the previous snapshot, never against gap rows.
  const anomalyHints = useMemo(() => {
    if (!sizeGrowth) return [];
    const dailyAvg = sizeGrowth.perDay;
    const sorted = [...trendData].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const hints: Array<{ date: string; text: string }> = [];
    let previous: StorageTrendPoint | null = null;
    for (const point of sorted) {
      if (point.anomaly && previous !== null) {
        const delta = point.total_dock_path_size - previous.total_dock_path_size;
        if (point.anomaly_type === 'shrink') {
          const text = t('storageTrendAnomalyHintShrink')
            .replace('{date}', point.date.slice(5))
            .replace('{delta}', formatSize(Math.abs(delta)))
            .replace('{extra}', '');
          hints.push({ date: point.date, text });
        } else {
          const extra = dailyAvg > 0 && delta > 0
            ? t('storageTrendAnomalyOverAvg').replace('{times}', String(Math.max(1, Math.round(delta / dailyAvg))))
            : '';
          const text = t('storageTrendAnomalyHintSize')
            .replace('{date}', point.date.slice(5))
            .replace('{delta}', signedSize(delta))
            .replace('{extra}', extra);
          hints.push({ date: point.date, text });
        }
      }
      if (point) previous = point;
    }
    return hints;
  }, [trendData, sizeGrowth, t]);

  const visibleAnomalyHints = showAllAnomalyHints
    ? anomalyHints
    : anomalyHints.slice(0, ANOMALY_HINT_LIMIT);

  // Activating a hint (click, Enter or Space) locates the day in the daily
  // detail, so a collapsed table is opened first; the scroll itself runs from
  // the effect below once the row exists in the DOM.
  const handleHighlight = useCallback((date: string) => {
    setHighlightDate(date);
    pendingScrollDate.current = date;
    setDetailExpanded(true);
    setHighlightClicks((prev) => prev + 1);
  }, []);

  useEffect(() => {
    if (pendingScrollDate.current === null || !detailExpanded) return;
    const row = tableRef.current?.querySelector<HTMLElement>(
      `[data-date="${pendingScrollDate.current}"]`,
    );
    if (!row) return;
    pendingScrollDate.current = null;
    row.scrollIntoView?.({ block: 'center' });
  }, [detailExpanded, highlightDate, hasData, highlightClicks]);

  const handleRangeChange = (_: unknown, value: string | null) => {
    if (value !== null) setRange(Number(value));
  };

  const handleScopeChange = (_: unknown, value: string | null) => {
    if (value === null) return;
    setScope(value as TrendScope);
    if (value === 'dock' && !selectedDockId && docks.length > 0) {
      setSelectedDockId(docks[0].dock_id);
    }
  };

  const handleRefresh = () => {
    void fetchTrend(range, scope === 'dock' ? selectedDockId : undefined);
  };

  // Chart dot of the whole (the total line): warning-coloured anomaly dots
  // (R19) and the highlighted date with a larger radius and a translucent
  // ring. A day is marked once, on this line only: the source and release
  // lines run close to the baseline, where a dot per line piled up into
  // several warning-coloured dots for a single day. The category lines and
  // the count chart (Q7) therefore get no dot renderer at all.
  const renderSizeDot = (props: { cx?: number; cy?: number; payload?: TrendChartRow }) => {
    const { cx, cy, payload } = props;
    if (!payload) return null;
    const isAnomaly = payload.anomaly === true;
    const isHighlighted = highlightDate !== null && payload.date === highlightDate;
    if (isAnomaly) {
      return (
        <g>
          <circle cx={cx} cy={cy} r={5} fill={chartTheme.series.anomaly} stroke={chartTheme.series.anomaly} strokeWidth={2} />
          {isHighlighted && <circle cx={cx} cy={cy} r={8} fill="none" stroke={chartTheme.warning} strokeWidth={2} strokeOpacity={0.4} />}
        </g>
      );
    }
    if (isHighlighted) {
      return <circle cx={cx} cy={cy} r={8} fill={chartTheme.series.total} stroke={chartTheme.warning} strokeWidth={2} strokeOpacity={0.4} />;
    }
    return null;
  };

  // Date ticks are plain "MM-DD" labels. Days without a snapshot get the same
  // tick as any other day: the lines bridge them (connectNulls) and the gap
  // count is reported once by the note under the charts.
  const renderDateTick = (props: XAxisTickContentProps) => {
    const { x, y, payload } = props;
    const date = payload.value;
    return (
      <text x={x} y={y} dy={12} textAnchor="middle" fill={chartTheme.textColor} fontSize={12}>
        {typeof date === 'string' ? date.slice(5) : ''}
      </text>
    );
  };

  const gapNote = gapCount > 0 ? t('storageTrendGapNote').replace('{count}', String(gapCount)) : null;

  const tableColumns: TranslationKey[] = [
    'storageTrendDate',
    'storageTrendStorageSize',
    'storageTrendGrowthAbsolute',
    'storageTrendFileCount',
  ];

  return (
    <Card>
      <CardContent sx={{ p: 2 }}>
        <SectionHeader title={t('storageTrendTitle')} mb={2} />

        {/* Toolbar: three groups with overline labels (02b section 5). */}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 2 }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <Typography variant="overline">{t('storageTrendGroupRange')}</Typography>
            <ToggleButtonGroup size="small" exclusive value={String(range)} onChange={handleRangeChange}>
              {ranges.map((r) => (
                <ToggleButton key={r.value} value={String(r.value)}>{t(r.label)}</ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <Typography variant="overline">{t('storageTrendGroupScope')}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ToggleButtonGroup size="small" exclusive value={scope} onChange={handleScopeChange}>
                <ToggleButton value="global">{t('storageTrendGlobal')}</ToggleButton>
                <ToggleButton value="dock" disabled={docks.length === 0}>{t('storageTrendByDock')}</ToggleButton>
              </ToggleButtonGroup>
              {scope === 'dock' && (
                <Select
                  size="small"
                  value={selectedDockId ?? ''}
                  onChange={(e) => setSelectedDockId(e.target.value || undefined)}
                >
                  <MenuItem value="">{t('storageTrendSelectDock')}</MenuItem>
                  {docks.map((d) => (
                    <MenuItem key={d.dock_id} value={d.dock_id}>{d.dock_name}</MenuItem>
                  ))}
                </Select>
              )}
            </Box>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <Typography variant="overline">{t('storageTrendGroupActions')}</Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, alignItems: 'flex-start' }}>
              <Button
                variant="outlined"
                size="small"
                startIcon={isFetching ? <CircularProgress size={14} /> : <RefreshIcon />}
                onClick={handleRefresh}
                disabled={isFetching}
              >
                {t('storageRefresh')}
              </Button>
              {latestDate !== null && (
                <Typography variant="caption" color="text.secondary">
                  {t('storageTrendCollectedThrough').replace('{date}', latestDate)}
                </Typography>
              )}
            </Box>
          </Box>
        </Box>

        {error && !hasData && (
          <Alert
            severity="error"
            sx={{ mt: 2 }}
            action={
              <Button color="inherit" size="small" onClick={handleRefresh}>{t('storageRetry')}</Button>
            }
          >
            {t('storageTrendLoadError')}
          </Alert>
        )}

        {showSkeleton && (
          <>
            <Box sx={{ display: 'flex', gap: 4, mt: 2, flexWrap: 'wrap' }}>
              {[0, 1, 2, 3].map((i) => (
                <Box key={i} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, flex: '1 1 96px' }}>
                  <Skeleton variant="text" width={64} />
                  <Skeleton variant="text" width={104} height={32} />
                </Box>
              ))}
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', rowGap: 2, mt: 2 }}>
              <Box sx={{ width: '100%', md: { width: '50%' } }}><Skeleton variant="rounded" height={240} /></Box>
              <Box sx={{ width: '100%', md: { width: '50%' } }}><Skeleton variant="rounded" height={240} /></Box>
            </Box>
          </>
        )}

        {showEmpty && (
          <Box sx={{ py: 4, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">{t('storageNoTrendData')}</Typography>
          </Box>
        )}

        {hasData && (
          <>
            {/* Summary row: four items, label above (caption) / value below (h3). */}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 5, rowGap: 2, mt: 2, mb: 2 }}>
              <Box data-testid="summary-growth" sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography variant="caption" color="text.secondary">{t('storageTrendTotalGrowth')}</Typography>
                <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {summaryReady ? signedSize(sizeGrowth!.bytes) : t('storageDataInsufficient')}
                </Typography>
              </Box>
              <Box data-testid="summary-daily-avg" sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography variant="caption" color="text.secondary">{t('storageTrendDailyAvg')}</Typography>
                {summaryReady ? (
                  <>
                    <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {signedSize(sizeGrowth!.perDay)}{t('storageTrendPerDay')}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {t('storageTrendCalendarDaysNote').replace('{days}', String(sizeGrowth!.calendarDays))}
                    </Typography>
                  </>
                ) : (
                  <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('storageDataInsufficient')}</Typography>
                )}
              </Box>
              <Box data-testid="summary-growth-rate" sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography variant="caption" color="text.secondary">{t('storageTrendRangeGrowthRate')}</Typography>
                <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {!summaryReady
                    ? t('storageDataInsufficient')
                    : sizeGrowth!.firstValue > 0
                      ? `${sizeGrowth!.bytes >= 0 ? '+' : ''}${pctInt(sizeGrowth!.bytes / sizeGrowth!.firstValue) ?? ''}`
                      : t('storageStatsUnavailable')}
                </Typography>
              </Box>
              <Box data-testid="summary-file-growth" sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography variant="caption" color="text.secondary">{t('storageTrendFileGrowth')}</Typography>
                {summaryReady ? (
                  <>
                    <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                      {signedInt(fileGrowth!.bytes)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {signedInt(Math.round(fileGrowth!.perDay))}{t('storageTrendPerDay')}
                    </Typography>
                  </>
                ) : (
                  <Typography variant="h3" sx={{ fontVariantNumeric: 'tabular-nums' }}>{t('storageDataInsufficient')}</Typography>
                )}
              </Box>
            </Box>

            {/* Two chart blocks side by side from md up, stacked below. */}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', rowGap: 2, columnGap: { xs: 0, md: 2 } }}>
              <Box data-testid="trend-size-card" sx={{ flexGrow: 1, flexShrink: 1, flexBasis: { xs: '100%', md: '0%' }, minWidth: 0 }}>
                <SectionHeader title={t('storageTrendSizeTitle')} mb={1} />
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={chartRows} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
                    <defs>
                      {sizeSeries.map((s) => (
                        <linearGradient key={s.gradientId} id={s.gradientId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={s.color} stopOpacity={0.8} />
                          <stop offset="95%" stopColor={s.color} stopOpacity={0.1} />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} />
                    <XAxis
                      dataKey="date"
                      stroke={chartTheme.axisColor}
                      tick={renderDateTick}
                    />
                    <YAxis
                      stroke={chartTheme.axisColor}
                      tick={{ fill: chartTheme.textColor, fontSize: 12 }}
                      tickFormatter={(v: number) => formatSize(v)}
                    />
                    <Tooltip
                      contentStyle={getChartTooltipStyle(chartTheme)}
                      formatter={(value, name) => {
                        const series = sizeSeries.find((s) => s.key === name);
                        return [formatSize(Number(Array.isArray(value) ? value[0] : value)), series ? series.label : (name ?? '')];
                      }}
                      labelFormatter={(label) => String(label)}
                    />
                    {sizeSeries.map((s, idx) => (
                      <Area
                        key={s.key}
                        type="monotone"
                        dataKey={s.key}
                        stroke={s.color}
                        fill={`url(#${s.gradientId})`}
                        strokeWidth={2}
                        strokeDasharray={chartTheme.getDashPattern(idx)}
                        name={s.key}
                        dot={s.key === 'total_dock_path_size' ? renderSizeDot : undefined}
                        connectNulls
                      />
                    ))}
                  </AreaChart>
                </ResponsiveContainer>
                {anomalyHints.length > 0 && (
                  <>
                    <Box
                      id={anomalyHintsId}
                      sx={{
                        mt: 1,
                        p: 1,
                        maxHeight: 96,
                        overflowY: 'auto',
                        borderRadius: 1,
                        backgroundColor: (mui) => mui.palette.custom.warningSubtle,
                      }}
                    >
                      {/* Each hint is one button, so it can be reached with Tab and
                          activated with Enter or Space, not by mouse only. */}
                      {visibleAnomalyHints.map((hint) => (
                        <ButtonBase
                          key={hint.date}
                          data-date={hint.date}
                          onClick={() => handleHighlight(hint.date)}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'flex-start',
                            gap: 1,
                            width: '100%',
                            textAlign: 'left',
                            // The hint carries a message worth copying.
                            userSelect: 'text',
                          }}
                        >
                          <Typography variant="caption">{hint.text}</Typography>
                          <Typography
                            variant="caption"
                            sx={{ color: 'primary.main', textDecoration: 'underline', flexShrink: 0 }}
                          >
                            {t('storageTrendJumpToDetail')}
                          </Typography>
                        </ButtonBase>
                      ))}
                    </Box>
                    {anomalyHints.length > ANOMALY_HINT_LIMIT && (
                      <Button
                        size="small"
                        aria-expanded={showAllAnomalyHints}
                        aria-controls={anomalyHintsId}
                        onClick={() => setShowAllAnomalyHints((prev) => !prev)}
                        sx={{ mt: 0.5 }}
                      >
                        {showAllAnomalyHints ? t('storageCollapseAll') : t('storageViewAll')}
                      </Button>
                    )}
                  </>
                )}
                <Box sx={{ display: 'flex', gap: 2, mt: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                  {sizeSeries.map((s) => (
                    <Box key={s.key} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <LegendDot color={s.color} />
                      <Typography variant="caption">{s.label}</Typography>
                    </Box>
                  ))}
                  <Box data-testid="trend-anomaly-legend" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <LegendDot color={chartTheme.series.anomaly} />
                    <Typography variant="caption">{t('storageTrendAnomalyPoint')}</Typography>
                  </Box>
                </Box>
              </Box>
              <Box data-testid="trend-count-card" sx={{ flexGrow: 1, flexShrink: 1, flexBasis: { xs: '100%', md: '0%' }, minWidth: 0 }}>
                <SectionHeader title={t('storageTrendCountTitle')} mb={1} />
                <ResponsiveContainer width="100%" height={240}>
                  <AreaChart data={chartRows} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
                    <defs>
                      {countSeries.map((s) => (
                        <linearGradient key={s.gradientId} id={s.gradientId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={s.color} stopOpacity={0.8} />
                          <stop offset="95%" stopColor={s.color} stopOpacity={0.1} />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.gridColor} />
                    <XAxis
                      dataKey="date"
                      stroke={chartTheme.axisColor}
                      tick={renderDateTick}
                    />
                    <YAxis
                      stroke={chartTheme.axisColor}
                      tick={{ fill: chartTheme.textColor, fontSize: 12 }}
                    />
                    <Tooltip
                      contentStyle={getChartTooltipStyle(chartTheme)}
                      formatter={(value, name) => {
                        const series = countSeries.find((s) => s.key === name);
                        return [Number(Array.isArray(value) ? value[0] : value).toLocaleString(), series ? series.label : (name ?? '')];
                      }}
                      labelFormatter={(label) => String(label)}
                    />
                    {countSeries.map((s, idx) => (
                      <Area
                        key={s.key}
                        type="monotone"
                        dataKey={s.key}
                        stroke={s.color}
                        fill={`url(#${s.gradientId})`}
                        strokeWidth={2}
                        strokeDasharray={chartTheme.getDashPattern(idx)}
                        name={s.key}
                        connectNulls
                      />
                    ))}
                  </AreaChart>
                </ResponsiveContainer>
                <Box sx={{ display: 'flex', gap: 2, mt: 1, flexWrap: 'wrap' }}>
                  {countSeries.map((s) => (
                    <Box key={s.key} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <LegendDot color={s.color} />
                      <Typography variant="caption">{s.label}</Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>

            {/* Gap note: shown once under the whole chart row; both charts share the same snapshot gaps. */}
            {gapNote !== null && (
              <Typography data-testid="trend-gap-note" variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                {gapNote}
              </Typography>
            )}

            {/* Daily detail: snapshot dates only, collapsed until expanded;
                expanded it scrolls under a sticky header. Anomaly days are
                marked on the chart and reachable through the hint buttons. */}
            <Box data-testid="trend-daily-section" sx={{ mt: 3 }}>
              <SectionHeader
                title={t('storageTrendDailyDetail')}
                mb={detailExpanded ? 1 : 0}
                action={
                  <Button
                    size="small"
                    aria-expanded={detailExpanded}
                    aria-controls={dailyDetailId}
                    onClick={() => setDetailExpanded((prev) => !prev)}
                  >
                    {detailExpanded ? t('collapse') : t('expand')}
                  </Button>
                }
              />
              {detailExpanded && (
                <TableContainer
                  data-testid="trend-daily-table"
                  ref={tableRef}
                  id={dailyDetailId}
                  sx={{ maxHeight: 320, overflowY: 'auto' }}
                >
                  <Table size="small" sx={{ '& .MuiTableCell-head': { fontWeight: 600 } }}>
                    <TableHead>
                      <TableRow>
                        {tableColumns.map((key) => (
                          <TableCell
                            key={key}
                            data-testid="trend-daily-header"
                            sx={{ position: 'sticky', top: 0, zIndex: 1, backgroundColor: 'background.paper' }}
                          >
                            {t(key)}
                          </TableCell>
                        ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {detailRows.map(({ date, point }, index) => {
                        // Growth is measured against the previous snapshot, never
                        // against the calendar days in between (which carry no data).
                        const previousPoint = index > 0 ? detailRows[index - 1].point : null;
                        const isHighlighted = highlightDate === date;
                        const sizeGrowthDelta = previousPoint !== null
                          ? point.total_dock_path_size - previousPoint.total_dock_path_size
                          : null;
                        return (
                          <TableRow
                            key={date}
                            data-date={date}
                            data-highlighted={isHighlighted ? 'true' : undefined}
                            sx={{ backgroundColor: isHighlighted ? (mui) => mui.palette.custom.warningSubtle : undefined }}
                          >
                            <TableCell>{date}</TableCell>
                            <TableCell>{formatSize(point.total_dock_path_size)}</TableCell>
                            <TableCell>{sizeGrowthDelta !== null ? signedSize(sizeGrowthDelta) : '—'}</TableCell>
                            <TableCell>{point.total_files_count.toLocaleString()}</TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          </>
        )}
      </CardContent>
    </Card>
  );
}
