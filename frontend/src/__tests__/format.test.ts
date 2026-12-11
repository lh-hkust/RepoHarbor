import { describe, it, expect } from 'vitest';
import { formatSize, platformDisplayName, SIZE_RANGES } from '../utils/format';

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
    expect(formatSize(1073741824)).toBe('1.0 GB');
  });

  it('formats 5368709120 bytes as 5.0 GB', () => {
    expect(formatSize(5368709120)).toBe('5.0 GB');
  });

  it('formats 1099511627776 bytes as TB', () => {
    expect(formatSize(1099511627776)).toBe('1.0 TB');
  });

  it('formats 5497558138880 bytes as 5.0 TB', () => {
    expect(formatSize(5497558138880)).toBe('5.0 TB');
  });

  it('formats 1125899906842624 bytes as PB', () => {
    expect(formatSize(1125899906842624)).toBe('1.0 PB');
  });

  it('clamps to PB for extremely large values', () => {
    const huge = 1024 ** 10;
    expect(formatSize(huge)).toMatch(/PB$/);
  });

  it('formats negative numbers with sign and magnitude (VI-22)', () => {
    expect(formatSize(-1)).toBe('-1 B');
    expect(formatSize(-512)).toBe('-512 B');
    expect(formatSize(-1024)).toBe('-1.0 KB');
    expect(formatSize(-1536)).toBe('-1.5 KB');
    expect(formatSize(-1048576)).toBe('-1.0 MB');
    expect(formatSize(-5368709120)).toBe('-5.0 GB');
    // VI-22 regression: storage shrinkage must not collapse to '0 B'.
    expect(formatSize(-20971520)).toBe('-20.0 MB');
  });

  it('formats a sub-byte negative magnitude as 0 B, never -0 B (VI-22)', () => {
    expect(formatSize(-0.49)).toBe('0 B');
    expect(formatSize(-0.4)).toBe('0 B');
    expect(formatSize(-0)).toBe('0 B');
    // From half a byte the magnitude rounds up to one byte and keeps its sign.
    expect(formatSize(-0.5)).toBe('-1 B');
  });

  it('formats NaN as 0 B', () => {
    expect(formatSize(NaN)).toBe('0 B');
  });

  it('formats Infinity as 0 B', () => {
    expect(formatSize(Infinity)).toBe('0 B');
  });
});

describe('platformDisplayName', () => {
  it('capitalizes known platforms', () => {
    expect(platformDisplayName('github')).toBe('GitHub');
    expect(platformDisplayName('gitlab')).toBe('GitLab');
    expect(platformDisplayName('gitea')).toBe('Gitea');
    expect(platformDisplayName('gitee')).toBe('Gitee');
    expect(platformDisplayName('bitbucket')).toBe('Bitbucket');
  });

  it('handles case-insensitive input', () => {
    expect(platformDisplayName('GITHUB')).toBe('GitHub');
    expect(platformDisplayName('GitLab')).toBe('GitLab');
  });

  it('capitalizes unknown platforms', () => {
    expect(platformDisplayName('codeberg')).toBe('Codeberg');
    expect(platformDisplayName('sourcehut')).toBe('Sourcehut');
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
