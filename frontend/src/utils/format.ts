export function formatSize(bytes: number): string {
  // VI-22: negative deltas (storage shrinkage) keep their sign and format the
  // absolute magnitude through the regular unit ladder.
  if (!Number.isFinite(bytes) || bytes === 0) return '0 B';
  const sign = bytes < 0 ? '-' : '';
  const abs = Math.abs(bytes);
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.max(0, Math.min(Math.floor(Math.log(abs) / Math.log(k)), units.length - 1));
  if (i === 0) {
    const rounded = Math.round(abs);
    // A sub-byte magnitude rounds to zero, so it must not keep a sign.
    return rounded === 0 ? '0 B' : `${sign}${rounded} B`;
  }
  const value = abs / Math.pow(k, i);
  return `${sign}${value.toFixed(1)} ${units[i]}`;
}

export function platformDisplayName(platform: string): string {
  const known: Record<string, string> = {
    github: 'GitHub',
    gitlab: 'GitLab',
    gitea: 'Gitea',
    gitee: 'Gitee',
    bitbucket: 'Bitbucket',
  };
  return known[platform.toLowerCase()] ?? platform.charAt(0).toUpperCase() + platform.slice(1).toLowerCase();
}

export const SIZE_RANGES = [
  { label: 'All', min: undefined as number | undefined, max: undefined as number | undefined },
  { label: '< 100MB', min: undefined as number | undefined, max: 100 * 1024 * 1024 },
  { label: '100MB - 1GB', min: 100 * 1024 * 1024, max: 1024 * 1024 * 1024 },
  { label: '1GB - 10GB', min: 1024 * 1024 * 1024, max: 10 * 1024 * 1024 * 1024 },
  { label: '> 10GB', min: 10 * 1024 * 1024 * 1024, max: undefined as number | undefined },
];
