export function truncateRepoLabel(owner: string, repo: string, maxLen: number): string {
  const label = `${owner}/${repo}`;
  if (label.length <= maxLen) return label;
  const prefix = `${owner}/`;
  const available = maxLen - prefix.length - 1;
  if (available <= 0) return `${label.slice(0, maxLen - 1)}…`;
  return `${prefix}${repo.slice(0, available)}…`;
}
