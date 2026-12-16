import type {
  DiskUsage,
  DiskUsageResponse,
  DockDiskUsage,
  DockStorageStats,
  RepoGrowthWindow,
  StorageTrendPoint,
  StorageTopRepoItem,
} from '../domain';
import { formatSize } from './format';

// Storage metrics derivation module (task T2): pure functions, no React/MUI/api.
// Field names and formulas follow data-contract.zh-CN.md sections 2-4.

// ---------------------------------------------------------------------------
// (1) Path and disk attribution
// ---------------------------------------------------------------------------

// Trims surrounding whitespace, unifies backslashes to forward slashes,
// collapses runs of slashes (keeping the two leading slashes of a UNC path),
// and strips a trailing slash (the root "/" stays).
export function normalizePath(path: string): string {
  let normalized = path.trim().replace(/\\/g, '/');
  const isUnc = normalized.startsWith('//');
  normalized = normalized.replace(/\/{2,}/g, '/');
  if (isUnc && !normalized.startsWith('//')) {
    normalized = `/${normalized}`;
  }
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

// Maps a path to the disk it lives on: a drive-letter path to its lowercase
// drive key ("d:"), a UNC path to "//server/share", any other absolute path to
// its first segment ("/data"), and anything unrecognizable to null.
export function diskKeyOfPath(path: string | null | undefined): string | null {
  if (path === null || path === undefined) return null;
  const normalized = normalizePath(path);
  if (normalized === '') return null;
  const drive = /^([a-zA-Z]):(\/|$)/.exec(normalized);
  if (drive) return `${drive[1].toLowerCase()}:`;
  if (normalized.startsWith('//')) {
    const parts = normalized.slice(2).split('/');
    if (parts.length >= 2 && parts[0] !== '' && parts[1] !== '') {
      return `//${parts[0]}/${parts[1]}`;
    }
    return null;
  }
  if (normalized.startsWith('/')) {
    const first = normalized.slice(1).split('/')[0];
    if (first !== '') return `/${first}`;
    return null;
  }
  return null;
}

// Whether two paths live on the same disk; null when either cannot be judged.
export function isSameDisk(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean | null {
  const keyA = diskKeyOfPath(a);
  const keyB = diskKeyOfPath(b);
  if (keyA === null || keyB === null) return null;
  return keyA === keyB;
}

// Display label for a path's disk: an uppercase drive key ("D:") for
// drive-letter paths, the disk key itself otherwise, and the original path
// when the disk cannot be recognized.
export function diskLabelOf(path: string): string {
  const key = diskKeyOfPath(path);
  if (key === null) return path;
  if (/^[a-zA-Z]:$/.test(key)) return key.toUpperCase();
  return key;
}

// ---------------------------------------------------------------------------
// (2) Calendar dates (trend points carry "YYYY-MM-DD" dates)
// ---------------------------------------------------------------------------

// Parses a "YYYY-MM-DD" key into a UTC midnight epoch millis; null if invalid.
// Deliberately uses Date.UTC instead of new Date('YYYY-MM-DD') whose behavior
// varies by browser timezone.
export function parseDateKey(date: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const time = Date.UTC(year, month - 1, day);
  const rolled = new Date(time);
  if (
    rolled.getUTCFullYear() !== year ||
    rolled.getUTCMonth() !== month - 1 ||
    rolled.getUTCDate() !== day
  ) {
    return null;
  }
  return time;
}

// Whole days from `from` to `to` (may be negative); null if either is invalid.
export function calendarDaysBetween(from: string, to: string): number | null {
  const fromTime = parseDateKey(from);
  const toTime = parseDateKey(to);
  if (fromTime === null || toTime === null) return null;
  return Math.round((toTime - fromTime) / 86400000);
}

// Adds/subtracts days and returns "YYYY-MM-DD" (months, years and leap years
// handled); null if the input date is invalid.
export function dateKeyOffset(date: string, offsetDays: number): string | null {
  const time = parseDateKey(date);
  if (time === null) return null;
  const shifted = new Date(time + offsetDays * 86400000);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// ---------------------------------------------------------------------------
// (3) Trend interval computation
// ---------------------------------------------------------------------------

export type TrendField =
  | 'total_dock_path_size'
  | 'total_sync_items_size'
  | 'total_source_size'
  | 'total_release_size'
  | 'total_files_count'
  | 'total_sync_items_count';

export interface GrowthResult {
  bytes: number; // last point minus first point (signed)
  calendarDays: number; // last date minus first date plus one
  perDay: number; // bytes / calendarDays
  firstValue: number; // value at the first point
  lastValue: number; // value at the last point
  startDate: string;
  endDate: string;
}

// Groups trend points by date, keeping the last occurrence of a duplicated
// date (later in the input array wins).
function lastPointByDate(points: StorageTrendPoint[]): Map<string, StorageTrendPoint> {
  const byDate = new Map<string, StorageTrendPoint>();
  for (const point of points) {
    byDate.set(point.date, point);
  }
  return byDate;
}

// Growth between the earliest and latest points, using calendar days between
// their dates (not array positions). Null when fewer than 2 distinct dates.
export function rangeGrowth(
  points: StorageTrendPoint[],
  field: TrendField = 'total_dock_path_size',
): GrowthResult | null {
  const byDate = lastPointByDate(points);
  const dates = [...byDate.keys()].sort();
  if (dates.length < 2) return null;
  const startDate = dates[0];
  const endDate = dates[dates.length - 1];
  const calendarDays = calendarDaysBetween(startDate, endDate);
  if (calendarDays === null) return null;
  const first = byDate.get(startDate)!;
  const last = byDate.get(endDate)!;
  const bytes = last[field] - first[field];
  return {
    bytes,
    calendarDays: calendarDays + 1,
    perDay: bytes / (calendarDays + 1),
    firstValue: first[field],
    lastValue: last[field],
    startDate,
    endDate,
  };
}

// Growth over the trailing windowDays days: anchor D is the latest date and
// the window starts at S = D - (windowDays - 1). The first point is the
// snapshot exactly on S, or the nearest date (earlier wins ties). Null when
// the first and last points are the same point.
export function windowGrowth(
  points: StorageTrendPoint[],
  windowDays: 7 | 30,
  field: TrendField = 'total_dock_path_size',
): GrowthResult | null {
  const byDate = lastPointByDate(points);
  const dates = [...byDate.keys()].sort();
  if (dates.length === 0) return null;
  const endDate = dates[dates.length - 1];
  const windowStart = dateKeyOffset(endDate, -(windowDays - 1));
  if (windowStart === null) return null;
  const lastPoint = byDate.get(endDate)!;
  let startDate: string;
  if (byDate.has(windowStart)) {
    startDate = windowStart;
  } else {
    startDate = dates.reduce((best, date) => {
      const bestDiff = Math.abs(calendarDaysBetween(best, windowStart)!);
      const diff = Math.abs(calendarDaysBetween(date, windowStart)!);
      if (diff < bestDiff || (diff === bestDiff && date < best)) return date;
      return best;
    });
  }
  const firstPoint = byDate.get(startDate)!;
  if (firstPoint === lastPoint) return null;
  const calendarDays = calendarDaysBetween(startDate, endDate);
  if (calendarDays === null) return null;
  const bytes = lastPoint[field] - firstPoint[field];
  return {
    bytes,
    calendarDays: calendarDays + 1,
    perDay: bytes / (calendarDays + 1),
    firstValue: firstPoint[field],
    lastValue: lastPoint[field],
    startDate,
    endDate,
  };
}

// Trailing-window per-day growth rate (default 30 days, always measured on
// total_dock_path_size). Effective points are the distinct dates inside
// [D - (windowDays - 1), D]; fewer than 3 distinct dates yields null. The
// daily rate divides the earliest-to-latest delta by their calendar days.
export function dailyGrowthRate(
  points: StorageTrendPoint[],
  windowDays = 30,
): { bytesPerDay: number; calendarDays: number; effectivePoints: number } | null {
  const byDate = lastPointByDate(points);
  const dates = [...byDate.keys()].sort();
  if (dates.length === 0) return null;
  const endDate = dates[dates.length - 1];
  const windowStart = dateKeyOffset(endDate, -(windowDays - 1));
  if (windowStart === null) return null;
  const effective = dates.filter((date) => {
    const diff = calendarDaysBetween(windowStart, date);
    return diff !== null && diff >= 0;
  });
  if (effective.length < 3) return null;
  const earliest = effective[0];
  const latest = effective[effective.length - 1];
  const firstValue = byDate.get(earliest)!['total_dock_path_size'];
  const lastValue = byDate.get(latest)!['total_dock_path_size'];
  const calendarDays = calendarDaysBetween(earliest, latest);
  if (calendarDays === null) return null;
  const days = calendarDays + 1;
  return {
    bytesPerDay: (lastValue - firstValue) / days,
    calendarDays: days,
    effectivePoints: effective.length,
  };
}

// Fills every calendar date between the earliest and latest dates, putting a
// null point where no snapshot exists; empty input yields an empty array.
export function fillDateGaps(
  points: StorageTrendPoint[],
): Array<{ date: string; point: StorageTrendPoint | null }> {
  const byDate = lastPointByDate(points);
  const dates = [...byDate.keys()].sort();
  if (dates.length === 0) return [];
  const first = dates[0];
  const last = dates[dates.length - 1];
  const result: Array<{ date: string; point: StorageTrendPoint | null }> = [];
  let current = first;
  while (current <= last) {
    result.push({ date: current, point: byDate.get(current) ?? null });
    const next = dateKeyOffset(current, 1);
    if (next === null) break;
    current = next;
  }
  return result;
}

// Sums all values, or null when any value is missing (merging docks: one
// missing measurement makes the combined measurement missing too).
export function sumNullable(values: Array<number | null>): number | null {
  let sum = 0;
  for (const value of values) {
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// (4) Days-until-full forecast and thresholds
// ---------------------------------------------------------------------------

export function forecastDiskFull(
  availableBytes: number,
  bytesPerDay: number | null,
): { days: number; bytesPerDay: number } | { days: null; reason: 'insufficient' | 'noGrowth' } {
  if (bytesPerDay === null) return { days: null, reason: 'insufficient' };
  if (bytesPerDay <= 0) return { days: null, reason: 'noGrowth' };
  if (availableBytes <= 0) return { days: 0, bytesPerDay };
  return { days: Math.max(1, Math.round(availableBytes / bytesPerDay)), bytesPerDay };
}

export function isBelowThreshold(
  availableBytes: number,
  thresholdGb: number | null | undefined,
): boolean {
  if (thresholdGb === null || thresholdGb === undefined) return false;
  return availableBytes < thresholdGb * 1024 ** 3;
}

// ---------------------------------------------------------------------------
// (5) Share and display helpers
// ---------------------------------------------------------------------------

// A repository's share of the total of all repositories in the ranking; null
// when the denominator is not positive.
export function repoShare(repoSize: number, allSizes: number[]): number | null {
  const total = allSizes.reduce((sum, size) => sum + size, 0);
  if (total <= 0) return null;
  return repoSize / total;
}

export function pctInt(ratio: number | null): string | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  return `${Math.round(ratio * 100)}%`;
}

export function pct1(ratio: number | null): string | null {
  if (ratio === null || !Number.isFinite(ratio)) return null;
  return `${(ratio * 100).toFixed(1)}%`;
}

export function signedSize(bytes: number): string {
  return bytes >= 0 ? `+${formatSize(bytes)}` : formatSize(bytes);
}

// A percentage that is already expressed in percent units (such as the
// `rate_pct` of a growth window), with one decimal and an explicit sign.
export function signedPct1(pct: number | null): string | null {
  if (pct === null || !Number.isFinite(pct)) return null;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function signedInt(n: number): string {
  const formatted = n.toLocaleString('en-US');
  return n >= 0 ? `+${formatted}` : formatted;
}

// ---------------------------------------------------------------------------
// (6) Freshness (R10 / C11)
// ---------------------------------------------------------------------------

export type Freshness =
  | { kind: 'timed'; source: 'diskScan'; takenAt: string } // snapshot_taken_at is a non-empty string
  | { kind: 'notScanned'; source: 'realtime' } // snapshot_taken_at is null: real-time stats, not yet scanned
  | { kind: 'none' } // field absent on old backends: show no time
  | { kind: 'sourceOnly'; source: 'syncMeasured' }; // numbers measured at sync time

export const SYNC_MEASURED_FRESHNESS: Freshness = { kind: 'sourceOnly', source: 'syncMeasured' };

export function diskScanFreshness(takenAt: string | null | undefined): Freshness {
  if (takenAt !== null && takenAt !== undefined && takenAt.length > 0) {
    return { kind: 'timed', source: 'diskScan', takenAt };
  }
  if (takenAt === null || takenAt === '') {
    return { kind: 'notScanned', source: 'realtime' };
  }
  return { kind: 'none' };
}

// ---------------------------------------------------------------------------
// (7) Disk row derivation
// ---------------------------------------------------------------------------

export interface DockOnDisk {
  dock: DockDiskUsage; // one entry of /api/disk-usage docks[]
  stats: DockStorageStats | null; // matching /api/stats/storage docks[] entry, null when missing
  pathBytes: number; // stats?.dock_path_size.total_size ?? 0 (disk scan value)
  filesCount: number | null; // stats?.dock_path_size.files_count ?? null
  syncItemsBytes: number | null; // stats?.sync_items_size.total ?? null (measured at sync time)
  otherFilesBytes: number | null; // max(pathBytes - syncItemsBytes, 0), null when either is unknown
}

export interface DiskRow {
  diskKey: string;
  label: string; // diskLabelOf result; first dock's root_path when unrecognized
  space: DiskUsage; // total/used/available of the first dock on this disk
  docks: DockOnDisk[];
  repoHarborBytes: number;
  usedPct: number; // used / total (0 when total <= 0)
  repoHarborPct: number; // repoHarborBytes / total
  availablePct: number; // available / total
  otherBytes: number; // max(total - repoHarborBytes - available, 0)
  includesCache: boolean; // the sync cache directory is on this disk
  includesProgramData: boolean; // the program data directory is on this disk
}

export interface DiskLayout {
  dockDisks: DiskRow[]; // order = first appearance of each disk in docks[]
  secondaryCacheDisk: { space: DiskUsage; label: string; includesProgramData: boolean } | null; // only when the cache disk is not any dock disk
  programDataElsewhere: string | null; // data_dir_path when program data is on neither a dock disk nor the cache disk
}

function sameCapacity(a: DiskUsage, b: DiskUsage): boolean {
  return (
    a.total_bytes === b.total_bytes &&
    a.used_bytes === b.used_bytes &&
    a.available_bytes === b.available_bytes
  );
}

export function buildDiskLayout(input: {
  diskUsage: DiskUsageResponse | null;
  stats: { docks: DockStorageStats[] } | null;
  overview: {
    cache_size?: number | null;
    program_data_size?: number | null;
    cache_dir_path?: string | null;
    data_dir_path?: string | null;
  } | null;
}): DiskLayout | null {
  const { diskUsage, stats, overview } = input;
  if (diskUsage === null || diskUsage.docks.length === 0) return null;

  const cacheDirPath = overview?.cache_dir_path ?? null;
  const dataDirPath = overview?.data_dir_path ?? null;
  const cacheKey = cacheDirPath === null ? null : diskKeyOfPath(cacheDirPath);
  const programDataKey = dataDirPath === null ? null : diskKeyOfPath(dataDirPath);

  const statsByDockId = new Map<string, DockStorageStats>();
  for (const dockStats of stats?.docks ?? []) {
    statsByDockId.set(dockStats.dock_id, dockStats);
  }

  const rows: DiskRow[] = [];
  const rowByKey = new Map<string, DiskRow>();

  for (const dock of diskUsage.docks) {
    const key = diskKeyOfPath(dock.root_path) ?? `dock:${dock.dock_id}`;
    let row = rowByKey.get(key);
    if (row === undefined) {
      row = {
        diskKey: key,
        label: diskLabelOf(dock.root_path),
        space: {
          total_bytes: dock.total_bytes,
          used_bytes: dock.used_bytes,
          available_bytes: dock.available_bytes,
        },
        docks: [],
        repoHarborBytes: 0,
        usedPct: 0,
        repoHarborPct: 0,
        availablePct: 0,
        otherBytes: 0,
        includesCache: false,
        includesProgramData: false,
      };
      rowByKey.set(key, row);
      rows.push(row);
    }
    const dockStats = statsByDockId.get(dock.dock_id) ?? null;
    const pathBytes = dockStats?.dock_path_size?.total_size ?? 0;
    const filesCount = dockStats?.dock_path_size?.files_count ?? null;
    const syncItemsBytes = dockStats?.sync_items_size?.total ?? null;
    const otherFilesBytes = syncItemsBytes === null ? null : Math.max(pathBytes - syncItemsBytes, 0);
    row.docks.push({ dock, stats: dockStats, pathBytes, filesCount, syncItemsBytes, otherFilesBytes });
  }

  // Cache / program-data membership by path key.
  for (const row of rows) {
    if (cacheKey !== null && cacheKey === row.diskKey) row.includesCache = true;
    if (programDataKey !== null && programDataKey === row.diskKey) row.includesProgramData = true;
  }
  // Fallback for an unrecognizable cache path: compare the capacity triples.
  if (cacheKey === null && diskUsage.cache) {
    for (const row of rows) {
      if (sameCapacity(row.space, diskUsage.cache)) row.includesCache = true;
    }
  }

  const cacheSize = overview?.cache_size ?? 0;
  const programDataSize = overview?.program_data_size ?? 0;
  for (const row of rows) {
    let repoHarborBytes = 0;
    for (const dock of row.docks) repoHarborBytes += dock.pathBytes;
    if (row.includesCache) repoHarborBytes += cacheSize;
    if (row.includesProgramData) repoHarborBytes += programDataSize;
    row.repoHarborBytes = repoHarborBytes;
    const total = row.space.total_bytes;
    row.usedPct = total > 0 ? row.space.used_bytes / total : 0;
    row.repoHarborPct = total > 0 ? repoHarborBytes / total : 0;
    row.availablePct = total > 0 ? row.space.available_bytes / total : 0;
    row.otherBytes = Math.max(total - repoHarborBytes - row.space.available_bytes, 0);
  }

  const cacheOnDockDisk = rows.some((row) => row.includesCache);
  let secondaryCacheDisk: DiskLayout['secondaryCacheDisk'] = null;
  if (diskUsage.cache && !cacheOnDockDisk) {
    secondaryCacheDisk = {
      space: diskUsage.cache,
      label: diskLabelOf(cacheDirPath ?? ''),
      includesProgramData: programDataKey !== null && programDataKey === cacheKey,
    };
  }

  const programDataOnDockDisk = rows.some((row) => row.includesProgramData);
  const programDataOnCacheDisk = secondaryCacheDisk?.includesProgramData ?? false;
  const programDataElsewhere = !programDataOnDockDisk && !programDataOnCacheDisk ? dataDirPath : null;

  return { dockDisks: rows, secondaryCacheDisk, programDataElsewhere };
}

// ---------------------------------------------------------------------------
// (8) Repository ranking metrics (growth ranking)
// ---------------------------------------------------------------------------

/** The metric a repository ranking is ordered by: the total size or the increment of a trailing window. */
export type RankingMetric = 'total' | '7d' | '30d';

// Length in days of every metric's window; the total metric has no window.
const RANKING_METRIC_DAYS: Record<RankingMetric, number | null> = { total: null, '7d': 7, '30d': 30 };

/** Number of days the metric's window spans (7 or 30); null for the total metric. */
export function metricWindowDays(metric: RankingMetric): number | null {
  return RANKING_METRIC_DAYS[metric];
}

/** Orders repositories by size, largest first; equal sizes keep the input order. */
export function rankBySize(repos: StorageTopRepoItem[]): StorageTopRepoItem[] {
  return repos
    .map((repo, index) => ({ repo, index }))
    .sort((a, b) => b.repo.storage_size - a.repo.storage_size || a.index - b.index)
    .map((entry) => entry.repo);
}

/**
 * The growth window of one ranking row under a growth metric. Null for the
 * total metric and when the row has no data for the window: the window is
 * null, or the row carries no `growth` field at all (older backends).
 */
export function growthWindowOf(repo: StorageTopRepoItem, metric: RankingMetric): RepoGrowthWindow | null {
  if (metric === 'total' || repo.growth === null || repo.growth === undefined) return null;
  // A growth object that omits the window key (instead of holding null) is "no data" as well.
  return repo.growth[metric] ?? null;
}

export interface RankingPartition {
  /** Rows with data for the metric: ordered by increment, largest first; equal increments keep the total-size order. */
  ranked: StorageTopRepoItem[];
  /** Rows without data for the metric, in total-size order. */
  insufficient: StorageTopRepoItem[];
}

/**
 * Splits a dataset for a ranking metric. Both lists together hold every row
 * exactly once. Under the total metric every row is ranked (by size) and
 * `insufficient` is empty.
 */
export function partitionByMetric(repos: StorageTopRepoItem[], metric: RankingMetric): RankingPartition {
  const bySize = rankBySize(repos);
  if (metric === 'total') return { ranked: bySize, insufficient: [] };
  const sizeRank = new Map<StorageTopRepoItem, number>();
  bySize.forEach((repo, index) => sizeRank.set(repo, index));
  const sizeOrder = (a: StorageTopRepoItem, b: StorageTopRepoItem) =>
    (sizeRank.get(a) ?? 0) - (sizeRank.get(b) ?? 0);
  const ranked: StorageTopRepoItem[] = [];
  const insufficient: StorageTopRepoItem[] = [];
  for (const repo of repos) {
    (growthWindowOf(repo, metric) === null ? insufficient : ranked).push(repo);
  }
  ranked.sort(
    (a, b) =>
      (growthWindowOf(b, metric)?.delta ?? 0) - (growthWindowOf(a, metric)?.delta ?? 0) ||
      sizeOrder(a, b),
  );
  insufficient.sort(sizeOrder);
  return { ranked, insufficient };
}

/**
 * Bar length of an increment, in percent of the largest absolute increment
 * among all rows with data; a zero increment (or no data) draws no bar.
 */
export function growthBarPct(delta: number | null, maxAbsDelta: number): number {
  if (delta === null || delta === 0 || maxAbsDelta <= 0) return 0;
  return (Math.abs(delta) / maxAbsDelta) * 100;
}

/** The largest absolute increment among the given rows; 0 when none has data. */
export function maxAbsDelta(repos: StorageTopRepoItem[], metric: RankingMetric): number {
  let max = 0;
  for (const repo of repos) {
    const window = growthWindowOf(repo, metric);
    if (window !== null) max = Math.max(max, Math.abs(window.delta));
  }
  return max;
}

export interface GrowthSummary {
  /** Sum of the increments of the rows with data (signed). */
  netDelta: number;
  /** Number of rows with data. */
  count: number;
  /** Latest window end date among the rows with data; null without data. */
  toDate: string | null;
}

/** Bottom-line figures of a growth ranking: net increment, rows with data and the data date. */
export function summarizeGrowth(repos: StorageTopRepoItem[], metric: RankingMetric): GrowthSummary {
  let netDelta = 0;
  let count = 0;
  let toDate: string | null = null;
  for (const repo of repos) {
    const window = growthWindowOf(repo, metric);
    if (window === null) continue;
    netDelta += window.delta;
    count += 1;
    if (toDate === null || window.to_date > toDate) toDate = window.to_date;
  }
  return { netDelta, count, toDate };
}

/** Identifies one "repository x dock" pair, the grain of a ranking row and of a drill-down row. */
export function dockRepoKey(dockId: string, repoId: string): string {
  return `${dockId}:${repoId}`;
}

/**
 * Growth windows of the ranking rows keyed by "dock id : repository id", so
 * rows that come from another response (the dock drill-down) can look up the
 * increment of the same repository x dock pair without another request.
 */
export function growthByDockRepo(
  repos: StorageTopRepoItem[],
  metric: RankingMetric,
): Map<string, RepoGrowthWindow | null> {
  const index = new Map<string, RepoGrowthWindow | null>();
  for (const repo of repos) {
    index.set(dockRepoKey(repo.dock_id, repo.repo_id), growthWindowOf(repo, metric));
  }
  return index;
}
