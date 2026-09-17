import { describe, it, expect } from 'vitest';
import { formatSize, SIZE_RANGES } from '../utils/format';

describe('formatSize', () => {
  it('formats 0 bytes', () => {
    expect(formatSize(0)).toBe('0 B');
  });

  it('formats 512 bytes', () => {
    expect(formatSize(512)).toBe('512 B');
  });

  it('formats 1023 bytes', () => {
    expect(formatSize(1023)).toBe('1023 B');
  });

  it('formats 1024 bytes as KB', () => {
    expect(formatSize(1024)).toBe('1.0 KB');
  });

  it('formats 1536 bytes as 1.5 KB', () => {
    expect(formatSize(1536)).toBe('1.5 KB');
  });

  it('formats 1048576 bytes as MB', () => {
    expect(formatSize(1048576)).toBe('1.0 MB');
  });

  it('formats 1572864 bytes as 1.5 MB', () => {
    expect(formatSize(1572864)).toBe('1.5 MB');
  });

  it('formats 1073741824 bytes as GB', () => {
    expect(formatSize(1073741824)).toBe('1.00 GB');
  });

  it('formats 5368709120 bytes as 5.00 GB', () => {
    expect(formatSize(5368709120)).toBe('5.00 GB');
  });
});

describe('SIZE_RANGES', () => {
  it('has 5 ranges', () => {
    expect(SIZE_RANGES).toHaveLength(5);
  });

  it('first range is All with no min/max', () => {
    expect(SIZE_RANGES[0].label).toBe('All');
    expect(SIZE_RANGES[0].min).toBeUndefined();
    expect(SIZE_RANGES[0].max).toBeUndefined();
  });

  it('second range is < 100MB', () => {
    expect(SIZE_RANGES[1].label).toBe('< 100MB');
    expect(SIZE_RANGES[1].min).toBeUndefined();
    expect(SIZE_RANGES[1].max).toBe(100 * 1024 * 1024);
  });

  it('third range is 100MB - 1GB', () => {
    expect(SIZE_RANGES[2].label).toBe('100MB - 1GB');
    expect(SIZE_RANGES[2].min).toBe(100 * 1024 * 1024);
    expect(SIZE_RANGES[2].max).toBe(1024 * 1024 * 1024);
  });

  it('fourth range is 1GB - 10GB', () => {
    expect(SIZE_RANGES[3].label).toBe('1GB - 10GB');
    expect(SIZE_RANGES[3].min).toBe(1024 * 1024 * 1024);
    expect(SIZE_RANGES[3].max).toBe(10 * 1024 * 1024 * 1024);
  });

  it('fifth range is > 10GB', () => {
    expect(SIZE_RANGES[4].label).toBe('> 10GB');
    expect(SIZE_RANGES[4].min).toBe(10 * 1024 * 1024 * 1024);
    expect(SIZE_RANGES[4].max).toBeUndefined();
  });
});
