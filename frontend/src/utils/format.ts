export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const SIZE_RANGES = [
  { label: 'All', min: undefined as number | undefined, max: undefined as number | undefined },
  { label: '< 100MB', min: undefined as number | undefined, max: 100 * 1024 * 1024 },
  { label: '100MB - 1GB', min: 100 * 1024 * 1024, max: 1024 * 1024 * 1024 },
  { label: '1GB - 10GB', min: 1024 * 1024 * 1024, max: 10 * 1024 * 1024 * 1024 },
  { label: '> 10GB', min: 10 * 1024 * 1024 * 1024, max: undefined as number | undefined },
];