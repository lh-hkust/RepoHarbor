import { describe, it, expect } from 'vitest'
import { formatSize } from '../utils/format'
import type {
  DiskUsage,
  DiskUsageResponse,
  DockDiskUsage,
  DockStorageStats,
  StorageOverview,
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
  fillDateGaps,
  forecastDiskFull,
  isBelowThreshold,
  isSameDisk,
  normalizePath,
  parseDateKey,
  pct1,
  pctInt,
  rangeGrowth,
  repoShare,
  signedInt,
  signedSize,
  sumNullable,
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
