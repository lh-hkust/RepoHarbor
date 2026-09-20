export function generateNamingPreview(strategy: string, dockPath?: string): string {
  if (!strategy) return '';
  let preview = strategy
    .replace(/\{owner\}/g, 'octocat')
    .replace(/\{repo\}/g, 'hello-world')
    .replace(/\{branch\}/g, 'main')
    .replace(/\{type\}/g, 'source')
    .replace(/\{host\}/g, 'github.com');
  if (dockPath) {
    const normalizedPath = dockPath.replace(/\\/g, '/');
    preview = `${normalizedPath}/${preview}`;
  }
  return preview;
}
