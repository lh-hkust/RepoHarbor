export const MAX_URL_LENGTH = 2048;

const KNOWN_PLATFORM_HOSTS: Record<string, string> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'gitea.com': 'gitea',
  'gitee.com': 'gitee',
  'bitbucket.org': 'bitbucket',
};

export interface UrlValidationResult {
  valid: boolean;
  error: string | null;
  hostname: string | null;
  platform: string | null;
  isKnownPlatform: boolean;
}

export interface UrlValidationMessages {
  urlNoNewlines: string;
  urlInvalidSsh: string;
  urlInvalidFormat: string;
  urlInvalidStructure: string;
  urlTooLong: string;
  urlInvalidHostname: string;
}

export function detectPlatform(hostname: string): string | null {
  const lower = hostname.toLowerCase();
  if (KNOWN_PLATFORM_HOSTS[lower]) return KNOWN_PLATFORM_HOSTS[lower];
  if (lower.includes('gitlab')) return 'gitlab';
  if (lower.includes('github')) return 'github';
  if (lower.includes('gitea')) return 'gitea';
  if (lower.includes('gitee')) return 'gitee';
  if (lower.includes('bitbucket')) return 'bitbucket';
  return null;
}

export function isKnownPlatformHost(hostname: string): boolean {
  return !!KNOWN_PLATFORM_HOSTS[hostname.toLowerCase()];
}

export function validateGitUrl(url: string, messages: UrlValidationMessages): UrlValidationResult {
  const trimmed = url.trim();

  if (!trimmed) {
    return { valid: false, error: null, hostname: null, platform: null, isKnownPlatform: false };
  }

  if (/\s/.test(trimmed)) {
    return { valid: false, error: messages.urlNoNewlines, hostname: null, platform: null, isKnownPlatform: false };
  }

  if (/^git@/i.test(trimmed) || /^ssh:\/\//i.test(trimmed)) {
    return { valid: false, error: messages.urlInvalidSsh, hostname: null, platform: null, isKnownPlatform: false };
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return { valid: false, error: messages.urlTooLong, hostname: null, platform: null, isKnownPlatform: false };
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, error: messages.urlInvalidFormat, hostname: null, platform: null, isKnownPlatform: false };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: messages.urlInvalidStructure, hostname: null, platform: null, isKnownPlatform: false };
  }

  const hostname = parsed.hostname.toLowerCase();

  if (!hostname || hostname.length < 3 || !hostname.includes('.')) {
    return { valid: false, error: messages.urlInvalidHostname, hostname, platform: null, isKnownPlatform: false };
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    return { valid: false, error: messages.urlInvalidStructure, hostname, platform: null, isKnownPlatform: false };
  }

  const platform = detectPlatform(hostname);
  const isKnownPlatform = isKnownPlatformHost(hostname);

  return {
    valid: true,
    error: null,
    hostname,
    platform,
    isKnownPlatform,
  };
}

export function isValidGitUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const segments = parsed.pathname.split('/').filter(Boolean);
    return segments.length >= 2;
  } catch {
    return false;
  }
}
