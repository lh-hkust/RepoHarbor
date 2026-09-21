export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.max(0, Math.min(Math.floor(Math.log(bytes) / Math.log(k)), units.length - 1));
  if (i === 0) return `${Math.round(bytes)} B`;
  const value = bytes / Math.pow(k, i);
  return `${value.toFixed(1)} ${units[i]}`;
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