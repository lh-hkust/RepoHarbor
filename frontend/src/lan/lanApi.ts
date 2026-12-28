import { logger } from '../utils/logger';
import {
  CONTROL_HEADER,
  CSRF_COOKIE,
  isLoopbackOrigin,
  isLan401,
  handleLan401,
  PAIRING_PAGE_PATH,
  mergeLanHeaders,
} from './lanSession';

/**
 * The base path of the LAN control plane.
 */
const LAN_BASE = '/api/lan';

/**
 * `GET /api/lan/status` response shape.
 */
export interface LanStatusResponse {
  enabled: boolean;
  listening: boolean;
  bind_address: string | null;
  bind_all_interfaces: boolean;
  port: number;
  stopped_by: string | null;
  last_error: string | null;
  last_error_at: string | null;
  san: unknown[];
  cert_fingerprint_sha256: string | null;
  sessions_count: number;
  pending_count: number;
  access_url?: string | null;
}

/**
 * `GET /api/lan/interfaces` response shape.
 */
export interface LanInterface {
  address: string;
  family: 'ipv4' | 'ipv6';
  in_san: boolean;
  recommended?: boolean;
}

export interface LanInterfacesResponse {
  interfaces: LanInterface[];
  recommended?: string | null;
}

/**
 * `GET /api/lan/settings` response shape.
 */
export interface LanSettingsResponse {
  enabled: boolean;
  bind_address: string | null;
  bind_all_interfaces: boolean;
  bind_all_confirmed_at: string | null;
  port: number;
  pairing: unknown;
  session: unknown;
  rate_limit: unknown;
  tls: {
    cert_fingerprint_sha256: string | null;
    generated_at: string | null;
    not_after: string | null;
    san: unknown[];
  };
}

/**
 * `PUT /api/lan/settings` request body.
 */
export interface UpdateLanSettingsRequest {
  bind_address?: string | null;
  bind_all_interfaces?: boolean | null;
  bind_all_confirmed?: boolean | null;
  port?: number | null;
  pairing?: unknown;
  session?: unknown;
  rate_limit?: unknown;
}

export interface EnableLanResponse {
  listening: boolean;
  listen_addr: string | null;
  cert_fingerprint_sha256: string | null;
  access_url?: string | null;
}

export interface DisableLanResponse {
  revoked_sessions: number;
}

export interface CertificateFingerprintResponse {
  cert_fingerprint_sha256: string | null;
}

export interface ResignCertificateResponse {
  cert_fingerprint_sha256: string;
  generated_at: string;
  not_after: string;
  san: unknown[];
  revoked_sessions: number;
}

export interface CreateInviteResponse {
  id: string;
  seq: number;
  code: string;
  /** The share link of the invite; absent when no LAN address is known. */
  share_url?: string | null;
  expires_at: string;
}

export interface InviteSummary {
  id: string;
  seq: number;
  created_at: string;
  expires_at: string;
}

export interface InviteListResponse {
  invites: InviteSummary[];
}

export interface PendingRequestSummary {
  id: string;
  device_name: string;
  peer_ip: string;
  requested_at: string;
  expires_at: string;
  invite_seq: number;
  state: 'pending' | 'approved' | 'rejected';
  decided_at: string | null;
  client?: ClientInfo | null;
}

export interface ClientInfo {
  browser?: string | null;
  browser_version?: string | null;
  os?: string | null;
  mobile?: boolean;
  language?: string | null;
}

export interface PendingListResponse {
  pending: PendingRequestSummary[];
}

export interface DecidePendingResponse {
  state: 'approved' | 'rejected';
}

export interface SessionSummary {
  id: string;
  device_name: string;
  authority: unknown;
  issued_at: string;
  expires_at: string;
  last_seen_at: string | null;
  client?: ClientInfo | null;
  peer_ip?: string | null;
  hostname?: string | null;
  user_name?: string | null;
}

export interface SessionListResponse {
  sessions: SessionSummary[];
}

export interface RevokeAllSessionsResponse {
  revoked_sessions: number;
}

/**
 * Fetches a LAN control-plane endpoint. Every call carries the
 * `X-RepoHarbor-Control: 1` header. On a LAN 401 the browser is
 * redirected to the pairing page and the promise rejects.
 */
async function lanReq<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const headers = mergeLanHeaders(options?.headers);
  headers[CONTROL_HEADER] = '1';

  const res = await fetch(`${LAN_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  if (!res.ok) {
    if (isLan401(res)) {
      handleLan401(res);
      throw new Error('lan: session expired');
    }
    let errorBody: { error?: string; detail?: string } | null = null;
    try {
      errorBody = await res.json();
    } catch {
      // Non-JSON error body; fall through to status text.
    }
    const code = errorBody?.error ?? res.statusText;
    const err = new Error(`lan: ${code} (${res.status})`) as Error & {
      status?: number;
      code?: string;
      detail?: string;
    };
    err.status = res.status;
    err.code = code;
    err.detail = errorBody?.detail;
    throw err;
  }

  // Some responses (204) have no body.
  const text = await res.text();
  return text ? JSON.parse(text) as T : null as unknown as T;
}

export const lanApi = {
  getStatus: () => lanReq<LanStatusResponse>('/status'),

  getInterfaces: () => lanReq<LanInterfacesResponse>('/interfaces'),

  getSettings: () => lanReq<LanSettingsResponse>('/settings'),

  updateSettings: (settings: UpdateLanSettingsRequest) =>
    lanReq<LanSettingsResponse>('/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }),

  enable: () => lanReq<EnableLanResponse>('/enable', { method: 'POST' }),

  disable: () => lanReq<DisableLanResponse>('/disable', { method: 'POST' }),

  getCertFingerprint: () =>
    lanReq<CertificateFingerprintResponse>('/cert/fingerprint'),

  resignCert: () =>
    lanReq<ResignCertificateResponse>('/cert/resign', { method: 'POST' }),

  downloadCa: async (): Promise<Blob> => {
    const headers = mergeLanHeaders();
    headers[CONTROL_HEADER] = '1';
    const res = await fetch(`${LAN_BASE}/cert/ca`, {
      headers,
      credentials: 'same-origin',
    });
    if (!res.ok) {
      if (isLan401(res)) {
        handleLan401(res);
        throw new Error('lan: session expired');
      }
      throw new Error(`lan: cert/ca failed (${res.status})`);
    }
    return res.blob();
  },

  createInvite: () =>
    lanReq<CreateInviteResponse>('/invites', { method: 'POST' }),

  listInvites: () => lanReq<InviteListResponse>('/invites'),

  deleteInvite: (id: string) =>
    lanReq<void>(`/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listPending: () => lanReq<PendingListResponse>('/pending'),

  approvePending: (id: string) =>
    lanReq<DecidePendingResponse>(
      `/pending/${encodeURIComponent(id)}/approve`,
      { method: 'POST' },
    ),

  rejectPending: (id: string) =>
    lanReq<DecidePendingResponse>(
      `/pending/${encodeURIComponent(id)}/reject`,
      { method: 'POST' },
    ),

  listSessions: () => lanReq<SessionListResponse>('/sessions'),

  revokeSession: (id: string) =>
    lanReq<void>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  revokeAllSessions: () =>
    lanReq<RevokeAllSessionsResponse>('/sessions/revoke-all', { method: 'POST' }),

  renameSession: (id: string, deviceName: string) =>
    lanReq<RenameResponse>(`/sessions/${encodeURIComponent(id)}/rename`, {
      method: 'POST',
      body: JSON.stringify({ device_name: deviceName }),
    }),

  renamePending: (id: string, deviceName: string) =>
    lanReq<RenameResponse>(`/pending/${encodeURIComponent(id)}/rename`, {
      method: 'POST',
      body: JSON.stringify({ device_name: deviceName }),
    }),
};

export interface RenameResponse {
  id: string;
  device_name: string;
}

/**
 * Probes `GET /api/health` to check whether the LAN session is still
 * valid. On a LAN 401 the browser is redirected to the pairing page
 * and `true` is returned. On any other outcome (200, network error,
 * non-LAN 401) `false` is returned and the caller should continue
 * with its normal reconnection logic.
 *
 * On a loopback origin this always returns `false` without making a
 * request — the baseline behavior is preserved.
 */
export async function probeHealthForLanSession(): Promise<boolean> {
  if (isLoopbackOrigin()) return false;

  try {
    const res = await fetch('/api/health', { credentials: 'same-origin' });
    if (isLan401(res)) {
      handleLan401(res);
      return true;
    }
    return false;
  } catch (e) {
    logger.warn('lan: health probe failed:', e);
    return false;
  }
}

/**
 * Re-exports for test access.
 */
export {
  LAN_BASE,
  CONTROL_HEADER,
  CSRF_COOKIE,
  isLoopbackOrigin,
  isLan401,
  handleLan401,
  PAIRING_PAGE_PATH,
  mergeLanHeaders,
};
