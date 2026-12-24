import { logger } from '../utils/logger';

/**
 * The response header that marks every response of the LAN listener.
 */
export const LAN_RESPONSE_HEADER = 'X-RepoHarbor-Lan';

/**
 * The request header every call to the local control plane has to carry.
 */
export const CONTROL_HEADER = 'X-RepoHarbor-Control';

/**
 * The request header that carries the CSRF token on authenticated
 * non-idempotent requests.
 */
export const CSRF_HEADER = 'X-CSRF-Token';

/**
 * Name of the cookie that holds the CSRF token. It is readable by scripts:
 * the frontend copies it into {@link CSRF_HEADER}.
 */
export const CSRF_COOKIE = 'lan_csrf';

/**
 * The path of the public pairing page on the LAN listener.
 */
export const PAIRING_PAGE_PATH = '/lan/pairing';

/**
 * Returns `true` when the current page origin is a loopback origin —
 * `localhost`, `127.0.0.1`, or `[::1]` on any port. On a loopback origin
 * the LAN session machinery is inactive: no CSRF header is injected, no
 * 401 redirect happens, and SSE port scanning stays enabled.
 */
export function isLoopbackOrigin(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

/**
 * Reads the `lan_csrf` cookie value. Returns `null` when the cookie is
 * absent — which is the case on loopback origins, where no session exists.
 */
export function getLanCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  const cookies = document.cookie.split(';');
  for (const raw of cookies) {
    const eq = raw.indexOf('=');
    if (eq < 0) continue;
    const name = raw.slice(0, eq).trim();
    if (name === CSRF_COOKIE) {
      const value = raw.slice(eq + 1).trim();
      return value || null;
    }
  }
  return null;
}

/**
 * Builds the final request headers for a LAN-aware request. The merge
 * order is:
 *
 * 1. `Content-Type: application/json` (default)
 * 2. Caller-supplied headers (may override `Content-Type`)
 * 3. `X-CSRF-Token` — only when a `lan_csrf` cookie exists
 *
 * When no `lan_csrf` cookie is present (loopback), no extra header is
 * added, so the request is identical to the baseline.
 *
 * This also fixes the baseline spread-order bug where caller headers
 * would wholesale-replace the default `Content-Type`.
 */
export function mergeLanHeaders(
  callerHeaders?: HeadersInit | null,
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (callerHeaders) {
    const entries =
      callerHeaders instanceof Headers
        ? Array.from(callerHeaders.entries())
        : Array.isArray(callerHeaders)
          ? callerHeaders
          : Object.entries(callerHeaders);
    for (const [key, value] of entries) {
      headers[key] = value as string;
    }
  }

  const csrf = getLanCsrfToken();
  if (csrf) {
    headers[CSRF_HEADER] = csrf;
  }

  return headers;
}

/**
 * Handles a 401 response that carries the `X-RepoHarbor-Lan: 1` response
 * header. On a loopback origin this is a no-op: the baseline 401 behavior
 * (throwing the error) is preserved. On a LAN origin the local state is
 * cleared and the browser is redirected to the pairing page.
 *
 * Returns `true` when the redirect was triggered, `false` otherwise.
 */
export function handleLan401(response: Response): boolean {
  if (isLoopbackOrigin()) return false;
  const lanHeader = response.headers.get(LAN_RESPONSE_HEADER);
  if (lanHeader !== '1') return false;

  logger.warn('lan: session expired, redirecting to pairing page');
  try {
    sessionStorage.clear();
  } catch {
    // sessionStorage may be unavailable in some contexts; the redirect
    // is the important part.
  }
  try {
    localStorage.clear();
  } catch {
    // localStorage may be unavailable in some contexts.
  }
  if (typeof window !== 'undefined') {
    window.location.href = PAIRING_PAGE_PATH;
  }
  return true;
}

/**
 * Returns `true` when the given fetch `Response` is a LAN 401 — a 401
 * status with the `X-RepoHarbor-Lan: 1` response header.
 */
export function isLan401(response: Response): boolean {
  return response.status === 401 && response.headers.get(LAN_RESPONSE_HEADER) === '1';
}
