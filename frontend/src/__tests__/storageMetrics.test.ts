import { describe, it, expect } from 'vitest'
import { formatSize } from '../utils/format'
import type {
  DiskUsage,
  DiskUsageResponse,
  DockDiskUsage,
  DockStorageStats,
  RepoGrowth,
  RepoGrowthWindow,
  StorageOverview,
  StorageTopRepoItem,
  StorageTrendPoint,
} from '../domain'
import {
  buildDiskLayout,
  calendarDaysBetween,
  dailyGrowthRate,
  dateKeyOffset,
  diskKeyOfPath,
  diskLabelOf,
  diskScanFreshness,
  dockRepoKey,
  fillDateGaps,
  forecastDiskFull,
  growthBarPct,
  growthByDockRepo,
  growthWindowOf,
  isBelowThreshold,
  isSameDisk,
  maxAbsDelta,
  metricWindowDays,
  normalizePath,
  parseDateKey,
  pct1,
  pctInt,
  partitionByMetric,
  rankBySize,
  rangeGrowth,
  repoShare,
  signedInt,
  signedPct1,
  signedSize,
  sumNullable,
  summarizeGrowth,
  windowGrowth,
} from '../utils/storageMetrics'

const GIB = 1024 ** 3
const gb = (n: number) => Math.round(n * GIB)

function point(date: string, value: number): StorageTrendPoint {
  return {
    date,
    total_dock_path_size: value,
    total_sync_items_size: 0,
    total_source_size: 0,
    total_release_size: 0,
    total_files_count: 0,
    total_sync_items_count: 0,
    growth_rate: null,
    anomaly: false,
    anomaly_type: null,
  }
}

function dock(
  id: string,
  name: string,
  rootPath: string,
  totalGb: number,
  usedGb: number,
  availableGb: number,
): DockDiskUsage {
  return {
    dock_id: id,
    dock_name: name,
    root_path: rootPath,
    total_bytes: gb(totalGb),
    used_bytes: gb(usedGb),
    available_bytes: gb(availableGb),
  }
}

function statsFor(id: string, name: string, pathGb: number, syncGb: number): DockStorageStats {
  return {
    dock_id: id,
    dock_name: name,
    sync_items_count: 10,
    dock_path_size: { files_count: 100, total_size: gb(pathGb) },
    sync_items_size: {
      total: gb(syncGb),
      source_size: gb(syncGb / 2),
      release_size: gb(syncGb / 2),
      source_count: 5,
      release_count: 5,
    },
    last_synced_at: '2026-12-13 08:00:00',
  }
}

describe('path and disk attribution', () => {
  it('normalizePath trims, unifies separators and collapses slashes', () => {
    expect(normalizePath('  C:\\Users\\a  ')).toBe('C:/Users/a')
    expect(normalizePath('D:\\x\\y')).toBe('D:/x/y')
    expect(normalizePath('/data//rh///')).toBe('/data/rh')
    expect(normalizePath('C:/x/')).toBe('C:/x')
    expect(normalizePath('/')).toBe('/')
  })

  it('normalizePath keeps the leading double slash of a UNC path', () => {
    expect(normalizePath('\\\\server\\share\\x')).toBe('//server/share/x')
    expect(normalizePath('\\\\server\\share\\')).toBe('//server/share')
  })

  it('diskKeyOfPath normalizes windows unc and posix paths', () => {
    expect(diskKeyOfPath('D:\\Test\\a')).toBe('d:')
    expect(diskKeyOfPath('d:/test/b')).toBe('d:')
    expect(diskKeyOfPath('\\\\srv\\share\\x')).toBe('//srv/share')
    expect(diskKeyOfPath('/data/rh')).toBe('/data')
    expect(diskKeyOfPath('')).toBeNull()
    expect(diskKeyOfPath('relative/x')).toBeNull()
    expect(diskKeyOfPath(null)).toBeNull()
    expect(diskKeyOfPath(undefined)).toBeNull()
  })

  it('isSameDisk compares disk keys case-insensitively', () => {
    expect(isSameDisk('D:\\Test\\a', 'd:/test/b')).toBe(true)
    expect(isSameDisk('D:\\Test\\a', 'E:\\x')).toBe(false)
  })

  it('isSameDisk returns null when either path cannot be judged', () => {
    expect(isSameDisk('D:\\Test\\a', 'relative/x')).toBeNull()
    expect(isSameDisk(null, 'D:\\x')).toBeNull()
    expect(isSameDisk(undefined, 'D:\\x')).toBeNull()
  })

  it('diskLabelOf uppercases drive labels', () => {
    expect(diskLabelOf('d:\\x')).toBe('D:')
  })

  it('diskLabelOf returns the original path when unrecognized', () => {
    expect(diskLabelOf('relative/x')).toBe('relative/x')
  })
})

describe('calendar dates', () => {
  it('parseDateKey parses valid keys and rejects invalid ones', () => {
    expect(parseDateKey('2026-11-14')).toBe(Date.UTC(2026, 10, 14))
    expect(parseDateKey('2026-02-30')).toBeNull()
    expect(parseDateKey('2026-13-01')).toBeNull()
    expect(parseDateKey('abc')).toBeNull()
  })

  it('calendarDaysBetween handles month year and leap boundaries', () => {
    expect(calendarDaysBetween('2026-11-14', '2026-12-13')).toBe(29)
    expect(calendarDaysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(calendarDaysBetween('2028-02-28', '2028-03-01')).toBe(2)
    expect(calendarDaysBetween('2026-02-30', '2026-03-01')).toBeNull()
    expect(calendarDaysBetween('2026-13-01', '2026-03-01')).toBeNull()
    expect(calendarDaysBetween('abc', '2026-03-01')).toBeNull()
    expect(calendarDaysBetween('2026-01-01', 'abc')).toBeNull()
  })

  it('dateKeyOffset crosses month and year', () => {
    expect(dateKeyOffset('2026-03-01', -1)).toBe('2026-02-28')
    expect(dateKeyOffset('2028-03-01', -1)).toBe('2028-02-29')
    expect(dateKeyOffset('2026-01-01', -1)).toBe('2025-12-31')
    expect(dateKeyOffset('2026-02-30', -1)).toBeNull()
  })
})

describe('trend intervals', () => {
  it('rangeGrowth divides by calendar days not by point count', () => {
    const entries: Array<[string, number]> = [
      ['2026-11-14', 8_000_000_000],
      ['2026-11-17', 8_900_000_000],
      ['2026-11-20', 9_800_000_000],
      ['2026-11-23', 10_700_000_000],
      ['2026-11-26', 11_600_000_000],
      ['2026-11-29', 12_500_000_000],
      ['2026-12-02', 13_400_000_000],
      ['2026-12-05', 14_300_000_000],
      ['2026-12-08', 15_200_000_000],
      ['2026-12-11', 16_100_000_000],
      ['2026-12-13', 17_240_000_000],
    ]
    const points = entries.map(([date, value]) => point(date, value))
    const result = rangeGrowth(points)
    expect(result).not.toBeNull()
    expect(result!.bytes).toBe(9_240_000_000)
    expect(result!.calendarDays).toBe(30)
    expect(result!.perDay).toBe(308_000_000)
    expect(result!.startDate).toBe('2026-11-14')
    expect(result!.endDate).toBe('2026-12-13')
    expect(result!.firstValue).toBe(8_000_000_000)
    expect(result!.lastValue).toBe(17_240_000_000)
  })

  it('rangeGrowth sorts by date and keeps the last of duplicate dates', () => {
    const entries: Array<[string, number]> = [
      ['2026-11-14', 8_000_000_000],
      ['2026-12-13', 17_240_000_000],
    ]
    const points = entries.map(([date, value]) => point(date, value))
    expect(rangeGrowth([...points].reverse())).toEqual(rangeGrowth(points))

    const result = rangeGrowth([
      point('2026-11-14', 8_000_000_000),
      point('2026-12-13', 15_000_000_000),
      point('2026-12-13', 17_240_000_000),
    ])
    expect(result).not.toBeNull()
    expect(result!.lastValue).toBe(17_240_000_000)
    expect(result!.bytes).toBe(9_240_000_000)

    expect(rangeGrowth([])).toBeNull()
    expect(rangeGrowth([point('2026-11-14', 1)])).toBeNull()
    expect(rangeGrowth([point('2026-11-14', 1), point('2026-11-14', 2)])).toBeNull()
  })

  it('windowGrowth uses the snapshot on the window start date', () => {
    const daily = [
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ].map((date, i) => point(date, 8_000_000_000 + i * 100_000_000))
    const result = windowGrowth(daily, 7)
    expect(result).not.toBeNull()
    expect(result!.startDate).toBe('2026-12-07')
    expect(result!.endDate).toBe('2026-12-13')
    expect(result!.calendarDays).toBe(7)
  })

  it('windowGrowth falls back to the nearest date and prefers the earlier on ties', () => {
    const result = windowGrowth(
      [point('2026-12-06', 8_000_000_000), point('2026-12-08', 8_200_000_000), point('2026-12-13', 8_900_000_000)],
      7,
    )
    expect(result).not.toBeNull()
    expect(result!.startDate).toBe('2026-12-06')

    const nearest = windowGrowth([point('2026-12-08', 8_000_000_000), point('2026-12-13', 8_900_000_000)], 7)
    expect(nearest).not.toBeNull()
    expect(nearest!.startDate).toBe('2026-12-08')
  })

  it('windowGrowth returns null when the first and last points are the same', () => {
    expect(windowGrowth([point('2026-12-13', 1), point('2026-12-13', 2)], 7)).toBeNull()
    expect(windowGrowth([], 7)).toBeNull()
  })

  it('dailyGrowthRate requires three effective points and uses calendar days', () => {
    expect(dailyGrowthRate([])).toBeNull()
    expect(dailyGrowthRate([point('2026-12-10', 8_000_000_000), point('2026-12-13', 8_300_000_000)])).toBeNull()

    const result = dailyGrowthRate([
      point('2026-12-01', 8_000_000_000),
      point('2026-12-06', 8_400_000_000),
      point('2026-12-10', 8_500_000_000),
    ])
    expect(result).not.toBeNull()
    expect(result!.bytesPerDay).toBe(50_000_000)
    expect(result!.calendarDays).toBe(10)
    expect(result!.effectivePoints).toBe(3)

    const filtered = dailyGrowthRate([
      point('2026-11-13', 7_000_000_000),
      point('2026-11-14', 8_000_000_000),
      point('2026-11-20', 8_500_000_000),
      point('2026-12-13', 9_500_000_000),
    ])
    expect(filtered).not.toBeNull()
    expect(filtered!.effectivePoints).toBe(3)
    expect(filtered!.calendarDays).toBe(30)
    expect(filtered!.bytesPerDay).toBe(50_000_000)
  })

  it('fillDateGaps inserts null points for missing dates', () => {
    const filled = fillDateGaps([point('2026-11-14', 1), point('2026-11-16', 3)])
    expect(filled).toHaveLength(3)
    expect(filled.map((entry) => entry.date)).toEqual(['2026-11-14', '2026-11-15', '2026-11-16'])
    expect(filled[0].point).not.toBeNull()
    expect(filled[1].point).toBeNull()
    expect(filled[2].point).not.toBeNull()
    expect(fillDateGaps([])).toEqual([])
  })

  it('sumNullable returns null when any value is missing', () => {
    expect(sumNullable([1, 2])).toBe(3)
    expect(sumNullable([1, null])).toBeNull()
  })
})

describe('forecast and thresholds', () => {
  it('forecastDiskFull handles normal insufficient and no growth', () => {
    expect(forecastDiskFull(195_300_000_000, 890_000_000)).toEqual({ days: 219, bytesPerDay: 890_000_000 })
    expect(forecastDiskFull(195_300_000_000, null)).toEqual({ days: null, reason: 'insufficient' })
    expect(forecastDiskFull(195_300_000_000, 0)).toEqual({ days: null, reason: 'noGrowth' })
    expect(forecastDiskFull(195_300_000_000, -100)).toEqual({ days: null, reason: 'noGrowth' })
    expect(forecastDiskFull(0, 890_000_000)).toEqual({ days: 0, bytesPerDay: 890_000_000 })
  })

  it('isBelowThreshold compares against the setting', () => {
    const tenGb = 10 * 1024 ** 3
    expect(isBelowThreshold(9 * 1024 ** 3, 10)).toBe(true)
    expect(isBelowThreshold(tenGb, 10)).toBe(false)
    expect(isBelowThreshold(11 * 1024 ** 3, 10)).toBe(false)
    expect(isBelowThreshold(9 * 1024 ** 3, undefined)).toBe(false)
    expect(isBelowThreshold(9 * 1024 ** 3, null)).toBe(false)
  })
})

describe('share and display helpers', () => {
  it('repoShare uses the total of all repos as denominator', () => {
    expect(repoShare(6, [6, 3, 1])).toBeCloseTo(0.6, 12)
    expect(repoShare(3, [6, 3, 1])).toBeCloseTo(0.3, 12)
    expect(repoShare(1, [6, 3, 1])).toBeCloseTo(0.1, 12)
    expect(repoShare(6, [])).toBeNull()
    expect(repoShare(6, [0, 0])).toBeNull()
  })

  it('pctInt pct1 signedSize and signedInt format values', () => {
    expect(pctInt(0.006)).toBe('1%')
    expect(pct1(0.012)).toBe('1.2%')
    expect(pct1(0.27)).toBe('27.0%')
    expect(pctInt(null)).toBeNull()
    expect(pct1(null)).toBeNull()

    expect(signedSize(5)).toBe('+5 B')
    expect(signedSize(5)).toBe(`+${formatSize(5)}`)
    expect(signedSize(-5)).toBe('-5 B')

    expect(signedInt(3)).toBe('+3')
    expect(signedInt(-3)).toBe('-3')
  })

  it('signedPct1 formats a percentage with one decimal and a sign', () => {
    expect(signedPct1(16.28)).toBe('+16.3%')
    expect(signedPct1(-9.09)).toBe('-9.1%')
    expect(signedPct1(0)).toBe('+0.0%')
    expect(signedPct1(100)).toBe('+100.0%')
    expect(signedPct1(null)).toBeNull()
    expect(signedPct1(Number.NaN)).toBeNull()
  })
})

describe('disk scan freshness', () => {
  it('diskScanFreshness never falls back to last_snapshot_at', () => {
    expect(diskScanFreshness('2026-12-13 08:00:00')).toEqual({
      kind: 'timed',
      source: 'diskScan',
      takenAt: '2026-12-13 08:00:00',
    })
    expect(diskScanFreshness(null)).toEqual({ kind: 'notScanned', source: 'realtime' })
    expect(diskScanFreshness(undefined)).toEqual({ kind: 'none' })
    expect(diskScanFreshness('')).toEqual({ kind: 'notScanned', source: 'realtime' })
  })
})

describe('buildDiskLayout', () => {
  it('buildDiskLayout keeps cache on a separate secondary disk (T2-16)', () => {
    const diskUsage: DiskUsageResponse = {
      total_bytes: gb(720),
      used_bytes: gb(520),
      available_bytes: gb(195),
      docks: [dock('dock-d', 'Dock D', 'D:\\docks\\main', 720, 520, 195)],
      cache: { total_bytes: gb(200), used_bytes: gb(166), available_bytes: gb(33.8) },
    }
    const stats = { docks: [statsFor('dock-d', 'Dock D', 8.6, 8.2)] }
    const overview = {
      cache_size: gb(1),
      program_data_size: gb(2),
      cache_dir_path: 'C:\\cache',
      data_dir_path: 'C:\\data',
    }
    const layout = buildDiskLayout({ diskUsage, stats, overview })
    expect(layout).not.toBeNull()
    expect(layout!.dockDisks).toHaveLength(1)
    const row = layout!.dockDisks[0]
    expect(row.repoHarborBytes).toBe(gb(8.6))
    expect(row.includesCache).toBe(false)
    expect(row.includesProgramData).toBe(false)
    expect(row.otherBytes).toBe(gb(720) - gb(8.6) - gb(195))
    expect(row.usedPct).toBeCloseTo(520 / 720, 12)
    expect(layout!.secondaryCacheDisk).not.toBeNull()
    expect(layout!.secondaryCacheDisk!.label).toBe('C:')
    expect(layout!.secondaryCacheDisk!.includesProgramData).toBe(true)
  })

  it('buildDiskLayout merges cache into the dock disk when paths match (T2-17)', () => {
    const diskUsage: DiskUsageResponse = {
      total_bytes: gb(720),
      used_bytes: gb(520),
      available_bytes: gb(195),
      docks: [dock('dock-d', 'Dock D', 'D:\\docks\\main', 720, 520, 195)],
      cache: { total_bytes: gb(200), used_bytes: gb(166), available_bytes: gb(33.8) },
    }
    const stats = { docks: [statsFor('dock-d', 'Dock D', 8.6, 8.2)] }
    const overview = {
      cache_size: gb(1),
      program_data_size: gb(2),
      cache_dir_path: 'D:\\cache',
      data_dir_path: 'D:\\data',
    }
    const layout = buildDiskLayout({ diskUsage, stats, overview })
    expect(layout).not.toBeNull()
    const row = layout!.dockDisks[0]
    expect(row.repoHarborBytes).toBe(gb(8.6) + gb(1) + gb(2))
    expect(row.includesCache).toBe(true)
    expect(row.includesProgramData).toBe(true)
    expect(layout!.secondaryCacheDisk).toBeNull()
  })

  it('buildDiskLayout groups docks on one disk and tolerates missing stats (T2-18)', () => {
    const diskUsage: DiskUsageResponse = {
      total_bytes: gb(2000),
      used_bytes: gb(1200),
      available_bytes: gb(800),
      docks: [
        dock('dock-e1', 'Dock E1', 'E:\\docks\\a', 1000, 600, 400),
        dock('dock-e2', 'Dock E2', 'E:\\docks\\b', 1000, 600, 400),
      ],
      cache: { total_bytes: gb(200), used_bytes: gb(166), available_bytes: gb(33.8) },
    }
    const stats = { docks: [statsFor('dock-e1', 'Dock E1', 5, 4)] }
    const layout = buildDiskLayout({ diskUsage, stats, overview: null })
    expect(layout).not.toBeNull()
    expect(layout!.dockDisks).toHaveLength(1)
    expect(layout!.dockDisks[0].docks).toHaveLength(2)
    const [withStats, withoutStats] = layout!.dockDisks[0].docks
    expect(withStats.stats).not.toBeNull()
    expect(withStats.pathBytes).toBe(gb(5))
    expect(withoutStats.stats).toBeNull()
    expect(withoutStats.pathBytes).toBe(0)
    expect(withoutStats.filesCount).toBeNull()
    expect(withoutStats.syncItemsBytes).toBeNull()
    expect(withoutStats.otherFilesBytes).toBeNull()
  })

  it('buildDiskLayout falls back to capacity triples when paths are unknown (T2-19)', () => {
    const sameCache: DiskUsage = { total_bytes: gb(720), used_bytes: gb(520), available_bytes: gb(195) }
    const diskUsage: DiskUsageResponse = {
      total_bytes: gb(720),
      used_bytes: gb(520),
      available_bytes: gb(195),
      docks: [dock('dock-d', 'Dock D', 'D:\\docks\\main', 720, 520, 195)],
      cache: sameCache,
    }
    const stats = { docks: [statsFor('dock-d', 'Dock D', 8.6, 8.2)] }
    const overview = { cache_dir_path: '', data_dir_path: '' }

    const matching = buildDiskLayout({ diskUsage, stats, overview })
    expect(matching).not.toBeNull()
    expect(matching!.dockDisks[0].includesCache).toBe(true)

    const different = buildDiskLayout({
      diskUsage: { ...diskUsage, cache: { total_bytes: gb(200), used_bytes: gb(166), available_bytes: gb(33.8) } },
      stats,
      overview,
    })
    expect(different).not.toBeNull()
    expect(different!.dockDisks[0].includesCache).toBe(false)
    expect(different!.secondaryCacheDisk).not.toBeNull()
  })

  it('buildDiskLayout returns null without docks (T2-20)', () => {
    expect(buildDiskLayout({ diskUsage: null, stats: { docks: [] }, overview: null })).toBeNull()
    const empty: DiskUsageResponse = {
      total_bytes: 0,
      used_bytes: 0,
      available_bytes: 0,
      docks: [],
      cache: { total_bytes: 0, used_bytes: 0, available_bytes: 0 },
    }
    expect(buildDiskLayout({ diskUsage: empty, stats: { docks: [] }, overview: null })).toBeNull()
  })

  it('buildDiskLayout keeps percentages finite when the dock disk total is zero', () => {
    const diskUsage: DiskUsageResponse = {
      total_bytes: 0,
      used_bytes: 0,
      available_bytes: 0,
      docks: [dock('dock-z', 'Dock Z', 'D:\\zero', 0, 0, 0)],
      cache: { total_bytes: gb(200), used_bytes: gb(166), available_bytes: gb(33.8) },
    }
    const stats = { docks: [statsFor('dock-z', 'Dock Z', 8.6, 8.2)] }
    const layout = buildDiskLayout({ diskUsage, stats, overview: null })
    expect(layout).not.toBeNull()
    const row = layout!.dockDisks[0]
    expect(row.usedPct).toBe(0)
    expect(row.repoHarborPct).toBe(0)
    expect(row.availablePct).toBe(0)
    expect(Number.isFinite(row.usedPct)).toBe(true)
    expect(Number.isFinite(row.repoHarborPct)).toBe(true)
    expect(Number.isFinite(row.availablePct)).toBe(true)
    expect(row.repoHarborBytes).toBe(gb(8.6))
  })

  it('StorageOverview accepts snapshot_taken_at as optional (T2-22)', () => {
    const base: StorageOverview = {
      total_docks: 1,
      total_repos: 2,
      total_sync_items: 3,
      program_data_size: 0,
      cache_size: 0,
      disk_total_bytes: 0,
      disk_used_bytes: 0,
      disk_available_bytes: 0,
      data_source: 'test',
      data_dir_path: 'D:\\data',
      cache_dir_path: 'D:\\cache',
      last_snapshot_at: null,
      snapshot_age_seconds: null,
      days_until_full: null,
    }
    const absent: StorageOverview = { ...base }
    const asNull: StorageOverview = { ...base, snapshot_taken_at: null }
    const asString: StorageOverview = { ...base, snapshot_taken_at: '2026-12-13 08:00:00' }
    expect(absent.snapshot_taken_at).toBeUndefined()
    expect(asNull.snapshot_taken_at).toBeNull()
    expect(asString.snapshot_taken_at).toBe('2026-12-13 08:00:00')
    expect(true).toBe(true)
  })
})

describe('repository ranking metrics', () => {
  const MB = 1024 ** 2
  const dataDate = '2026-12-16'

  function window(deltaMb: number, ratePct: number | null, calendarDays = 7, toDate = dataDate): RepoGrowthWindow {
    return {
      delta: deltaMb * MB,
      rate_pct: ratePct,
      from_date: '2026-12-10',
      to_date: toDate,
      calendar_days: calendarDays,
    }
  }

  // Without a `growth` argument the row carries no growth field (old backend);
  // `null` is the new backend answering "no data" for both windows.
  function topRepo(id: string, sizeMb: number, growth?: RepoGrowth | null): StorageTopRepoItem {
    return {
      repo_id: id,
      repo_name: `name-${id}`,
      repo_owner: 'owner',
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      platform: 'github',
      storage_size: sizeMb * MB,
      sync_items_count: 1,
      source_count: 1,
      release_count: 0,
      ...(growth === undefined ? {} : { growth }),
    }
  }

  const rows: StorageTopRepoItem[] = [
    topRepo('a', 500, { '7d': window(70, 16.28), '30d': window(210, 70) }),
    topRepo('b', 450, { '7d': window(70, 18.42), '30d': window(-45, -9.09) }),
    topRepo('c', 400, { '7d': window(-10, -9.09), '30d': window(50, 12.5) }),
    topRepo('d', 300, { '7d': window(300, null, 3), '30d': window(300, null, 3) }),
    topRepo('e', 100, { '7d': window(0, 0), '30d': window(0, 0) }),
    topRepo('f', 350, { '7d': null, '30d': window(20, 6) }),
    topRepo('g', 250, { '7d': null, '30d': null }),
    topRepo('h', 50),
    topRepo('i', 200, null),
  ]
  const ids = (items: StorageTopRepoItem[]) => items.map((item) => item.repo_id)

  it('metricWindowDays gives the window length of every metric', () => {
    expect(metricWindowDays('total')).toBeNull()
    expect(metricWindowDays('7d')).toBe(7)
    expect(metricWindowDays('30d')).toBe(30)
  })

  it('rankBySize orders by size, largest first, and keeps the input order on ties', () => {
    expect(ids(rankBySize(rows))).toEqual(['a', 'b', 'c', 'f', 'd', 'g', 'i', 'e', 'h'])
    const ties = [topRepo('x', 10), topRepo('y', 30), topRepo('z', 10)]
    expect(ids(rankBySize(ties))).toEqual(['y', 'x', 'z'])
    expect(rankBySize([])).toEqual([])
  })

  it('growthWindowOf returns null for the total metric and for rows without data', () => {
    expect(growthWindowOf(rows[0], 'total')).toBeNull()
    expect(growthWindowOf(rows[0], '7d')).toBe(rows[0].growth!['7d'])
    expect(growthWindowOf(rows[0], '30d')).toBe(rows[0].growth!['30d'])
    // A null window, a null growth object and a missing growth field are all "no data".
    expect(growthWindowOf(rows[5], '7d')).toBeNull()
    expect(growthWindowOf(rows[6], '7d')).toBeNull()
    expect(growthWindowOf(rows[8], '7d')).toBeNull()
    expect(growthWindowOf(rows[7], '7d')).toBeNull()
    expect(growthWindowOf(rows[7], '30d')).toBeNull()
    // A growth object that lacks the window key altogether is "no data" as well.
    const keyed = { ...topRepo('j', 10), growth: { '30d': null } as unknown as RepoGrowth }
    expect(growthWindowOf(keyed, '7d')).toBeNull()
  })

  it('partitionByMetric ranks every row by size under the total metric', () => {
    const { ranked, insufficient } = partitionByMetric(rows, 'total')
    expect(ids(ranked)).toEqual(['a', 'b', 'c', 'f', 'd', 'g', 'i', 'e', 'h'])
    expect(insufficient).toEqual([])
  })

  it('partitionByMetric orders rows with data by increment and puts rows without data last', () => {
    const week = partitionByMetric(rows, '7d')
    // Largest increment first, shrunken rows after; equal increments keep the total-size order (a before b).
    expect(ids(week.ranked)).toEqual(['d', 'a', 'b', 'e', 'c'])
    // Rows without data follow in total-size order, whatever their input order.
    expect(ids(week.insufficient)).toEqual(['f', 'g', 'i', 'h'])
    expect(ids([...week.ranked, ...week.insufficient]).sort()).toEqual(ids(rows).sort())

    const month = partitionByMetric(rows, '30d')
    expect(ids(month.ranked)).toEqual(['d', 'a', 'c', 'f', 'e', 'b'])
    expect(ids(month.insufficient)).toEqual(['g', 'i', 'h'])
  })

  it('partitionByMetric breaks equal increments by total size, not by input order', () => {
    // The smaller repositories come first in the input; the tie is still broken by total size.
    const tied = [
      topRepo('b', 450, { '7d': window(70, 18.42), '30d': null }),
      topRepo('z', 250, { '7d': window(70, 20), '30d': null }),
      topRepo('a', 500, { '7d': window(70, 16.28), '30d': null }),
    ]
    expect(ids(partitionByMetric(tied, '7d').ranked)).toEqual(['a', 'b', 'z'])
    // A larger increment in between keeps its lead over the tied rows.
    const mixed = [tied[1], topRepo('d', 300, { '7d': window(300, null, 3), '30d': null }), tied[0], tied[2]]
    expect(ids(partitionByMetric(mixed, '7d').ranked)).toEqual(['d', 'a', 'b', 'z'])
    // Zero increments tie the same way.
    const zero = [
      topRepo('e', 100, { '7d': window(0, 0), '30d': null }),
      topRepo('c', 400, { '7d': window(0, 0), '30d': null }),
      topRepo('d', 300, { '7d': window(0, 0), '30d': null }),
    ]
    expect(ids(partitionByMetric(zero, '7d').ranked)).toEqual(['c', 'd', 'e'])
  })

  it('partitionByMetric keeps every row without data when nothing has data', () => {
    const legacy = [topRepo('a', 500), topRepo('b', 450, { '7d': null, '30d': null })]
    for (const metric of ['7d', '30d'] as const) {
      const { ranked, insufficient } = partitionByMetric(legacy, metric)
      expect(ranked).toEqual([])
      expect(ids(insufficient)).toEqual(['a', 'b'])
    }
    expect(partitionByMetric([], '7d')).toEqual({ ranked: [], insufficient: [] })
  })

  it('growthBarPct measures the absolute increment against the largest one', () => {
    expect(growthBarPct(300 * MB, 300 * MB)).toBe(100)
    expect(growthBarPct(-10 * MB, 300 * MB)).toBeCloseTo((10 / 300) * 100, 12)
    expect(growthBarPct(150 * MB, 300 * MB)).toBe(50)
    // A zero increment and a row without data draw no bar.
    expect(growthBarPct(0, 300 * MB)).toBe(0)
    expect(growthBarPct(null, 300 * MB)).toBe(0)
    expect(growthBarPct(5, 0)).toBe(0)
  })

  it('maxAbsDelta takes the largest absolute increment over rows with data', () => {
    expect(maxAbsDelta(rows, '7d')).toBe(300 * MB)
    expect(maxAbsDelta(rows, '30d')).toBe(300 * MB)
    expect(maxAbsDelta([rows[1], rows[2]], '7d')).toBe(70 * MB)
    expect(maxAbsDelta([rows[1]], '30d')).toBe(45 * MB)
    expect(maxAbsDelta(rows.slice(5), '7d')).toBe(0)
    expect(maxAbsDelta(rows, 'total')).toBe(0)
  })

  it('summarizeGrowth nets the increments of the rows with data', () => {
    const week = partitionByMetric(rows, '7d').ranked
    expect(summarizeGrowth(week, '7d')).toEqual({ netDelta: 430 * MB, count: 5, toDate: dataDate })
    const month = partitionByMetric(rows, '30d').ranked
    expect(summarizeGrowth(month, '30d')).toEqual({ netDelta: 535 * MB, count: 6, toDate: dataDate })
  })

  it('summarizeGrowth reports the latest end date and nothing without data', () => {
    const mixed = [
      topRepo('a', 500, { '7d': window(70, 16.28, 7, '2026-12-15'), '30d': null }),
      topRepo('b', 450, { '7d': window(-20, -4.26, 7, '2026-12-16'), '30d': null }),
      topRepo('c', 400, { '7d': null, '30d': null }),
    ]
    expect(summarizeGrowth(mixed, '7d')).toEqual({ netDelta: 50 * MB, count: 2, toDate: '2026-12-16' })
    expect(summarizeGrowth([mixed[2]], '7d')).toEqual({ netDelta: 0, count: 0, toDate: null })
    expect(summarizeGrowth([], '30d')).toEqual({ netDelta: 0, count: 0, toDate: null })
  })

  it('growthByDockRepo keys the windows by dock and repository id', () => {
    const index = growthByDockRepo(rows, '7d')
    expect(dockRepoKey('dock-1', 'a')).toBe('dock-1:a')
    expect(index.get(dockRepoKey('dock-1', 'a'))).toBe(rows[0].growth!['7d'])
    expect(index.get('dock-1:f')).toBeNull()
    expect(index.get('dock-1:h')).toBeNull()
    expect(index.get('dock-2:a')).toBeUndefined()
    expect(index.size).toBe(rows.length)
  })
})
