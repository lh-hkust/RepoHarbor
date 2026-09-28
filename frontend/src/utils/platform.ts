export function getPlatform(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform: string } };
  return nav.userAgentData?.platform || navigator.platform || '';
}

export function isWindowsPlatform(): boolean {
  return getPlatform().toLowerCase().includes('win');
}

export function getPathSeparator(): string {
  return isWindowsPlatform() ? '\\' : '/';
}
