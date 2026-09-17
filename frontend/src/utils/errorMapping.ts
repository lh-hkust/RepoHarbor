import type { ToastType } from '../components/Toast';

export interface ErrorMapping {
  category: string;
  message: string;
  type: ToastType;
  action?: { label: string; route?: string };
  retryAfter?: number;
}

function categoryToToastType(category: string): ToastType {
  switch (category) {
    case 'auth':
    case 'not_found':
    case 'server':
    case 'network':
    case 'timeout':
    case 'storage':
      return 'error';
    case 'validation':
    case 'conflict':
    case 'rate_limit':
    case 'quota':
      return 'warning';
    default:
      return 'error';
  }
}

export function mapApiError(
  status: number | undefined,
  detail: string | undefined,
  errorCategory?: string,
): ErrorMapping {
  if (errorCategory) {
    const action = errorCategory === 'auth'
      ? { label: 'Check credentials', route: '/settings/program' }
      : undefined;
    return {
      category: errorCategory,
      message: detail || `Request failed (${status ?? 'unknown'}).`,
      type: categoryToToastType(errorCategory),
      action,
    };
  }

  const detailLower = (detail || '').toLowerCase();

  if (
    status === 504 ||
    detailLower.includes('timeout') ||
    detailLower.includes('timed out') ||
    detailLower.includes('deadline exceeded')
  ) {
    return {
      category: 'timeout',
      message: 'The operation timed out. Please try again or check your network connection.',
      type: 'error',
      action: { label: 'Retry', route: undefined },
    };
  }

  if (
    detailLower.includes('authentication failed') ||
    status === 401 ||
    status === 403
  ) {
    return {
      category: 'auth',
      message: detail || 'Authentication failed. Check your token in Settings \u2192 Sync & Platforms.',
      type: 'error',
      action: { label: 'Check credentials', route: '/settings/program' },
    };
  }

  if (status === 429 || detailLower.includes('rate limit')) {
    const platformMatch = detailLower.match(/(?:rate limit(?:ed)?(?:\s+by)?\s+|\bfrom\s+)([\w.-]+)/i);
    const platform = platformMatch?.[1] || 'platform';
    const secondsMatch = detailLower.match(/(?:retry\s*(?:after|in)\s*)(\d+)/i);
    const retryAfter = secondsMatch ? parseInt(secondsMatch[1], 10) : undefined;
    const message = `Rate limited by ${platform}. Retry after ${retryAfter ?? 60}s.`;
    return {
      category: 'rate_limit',
      message: detail && !detailLower.includes('rate limit') ? detail : message,
      type: 'warning',
      retryAfter,
    };
  }

  if (detailLower.includes('repository not found') || status === 404) {
    return {
      category: 'not_found',
      message: detail || 'Repository not found. Please check the URL.',
      type: 'error',
    };
  }

  if (detailLower.includes('disk full') || detailLower.includes('no space left')) {
    return {
      category: 'storage',
      message: 'Not enough disk space to complete the operation.',
      type: 'error',
    };
  }

  if (
    detailLower.includes('network') ||
    detailLower.includes('connection refused') ||
    detailLower.includes('econnrefused')
  ) {
    return {
      category: 'network',
      message: 'Network error. Please check your connection.',
      type: 'error',
    };
  }

  if (status === 400 || status === 422) {
    return {
      category: 'validation',
      message: detail || 'Invalid request. Please check your input.',
      type: 'warning',
    };
  }
  if (status === 409) {
    return {
      category: 'conflict',
      message: detail || 'Operation conflicts with current state.',
      type: 'warning',
    };
  }
  if (status === 500 || status === 502 || status === 503) {
    return {
      category: 'server',
      message: detail || 'Server error. Please try again later.',
      type: 'error',
    };
  }
  if (status === undefined) {
    return {
      category: 'network',
      message: detail || 'Network error. Check your connection and try again.',
      type: 'error',
    };
  }
  return {
    category: 'unknown',
    message: detail || `Request failed (${status}).`,
    type: 'error',
  };
}
