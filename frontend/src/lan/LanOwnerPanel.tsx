import { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Button, Alert, AlertTitle, CircularProgress,
  TextField, Switch, Dialog, DialogTitle, DialogContent, DialogActions,
  IconButton, Chip, Divider, Collapse,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import RefreshIcon from '@mui/icons-material/Refresh';
import LanIcon from '@mui/icons-material/Lan';
import EditIcon from '@mui/icons-material/Edit';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';
import {
  lanApi,
  type LanStatusResponse,
  type LanInterface,
  type CreateInviteResponse,
  type PendingRequestSummary,
  type SessionSummary,
  type ClientInfo,
} from './lanApi';

interface LanOwnerPanelProps {
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
}

/**
 * The remaining validity of a share link, as `mm:ss`. An expired link
 * reports `00:00`.
 */
function shareLinkRemaining(expiresAt: string, nowMs: number): string {
  const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - nowMs) / 1000));
  const minutes = Math.floor(remaining / 60);
  const seconds = remaining % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Builds the secondary line for a session or pending request: the browser
 * (with version when known), the OS, the peer IP and the hostname, joined by
 * ` · `. Empty parts are skipped.
 */
function buildSecondaryLine(
  client: ClientInfo | null | undefined,
  peerIp: string | null | undefined,
  hostname: string | null | undefined,
  userName: string | null | undefined,
): string {
  const parts: string[] = [];
  if (client?.browser) {
    const bv = client.browser_version ? ` ${client.browser_version}` : '';
    parts.push(`${client.browser}${bv}`);
  }
  if (client?.os) parts.push(client.os);
  if (peerIp) parts.push(peerIp);
  if (hostname) parts.push(hostname);
  if (userName) parts.push(`(${userName})`);
  return parts.join(' · ');
}

/**
 * Disambiguates duplicate device names by appending a sequence number, like
 * `Microsoft Edge · Windows (2)`. The original names are not changed.
 */
function disambiguateNames<T extends { device_name: string }>(items: T[]): (T & { display_name: string })[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.device_name, (counts.get(item.device_name) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return items.map(item => {
    const total = counts.get(item.device_name) ?? 1;
    if (total <= 1) return { ...item, display_name: item.device_name };
    const n = (seen.get(item.device_name) ?? 0) + 1;
    seen.set(item.device_name, n);
    return { ...item, display_name: `${item.device_name} (${n})` };
  });
}

export function LanOwnerPanel({ onToast }: LanOwnerPanelProps) {
  const { t } = useConfig();
  const [status, setStatus] = useState<LanStatusResponse | null>(null);
  const [interfaces, setInterfaces] = useState<LanInterface[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [invite, setInvite] = useState<CreateInviteResponse | null>(null);
  const [pending, setPending] = useState<PendingRequestSummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [bindAddress, setBindAddress] = useState<string>('');
  const [bindAll, setBindAll] = useState(false);
  const [port, setPort] = useState<number>(8428);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [confirmBindAllOpen, setConfirmBindAllOpen] = useState(false);
  const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
  const [confirmRevokeAllOpen, setConfirmRevokeAllOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ kind: 'session' | 'pending'; id: string; current: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameLoading, setRenameLoading] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, iface] = await Promise.all([
        lanApi.getStatus(),
        lanApi.getInterfaces(),
      ]);
      setStatus(s);
      setInterfaces(iface.interfaces);
      setBindAddress(s.bind_address ?? '');
      setBindAll(s.bind_all_interfaces);
      setPort(s.port);
      try {
        const [p, sess] = await Promise.all([
          lanApi.listPending(),
          lanApi.listSessions(),
        ]);
        setPending(p.pending);
        setSessions(sess.sessions);
      } catch (e) {
        logger.warn('lan: failed to load pending/sessions:', e);
      }
    } catch (e) {
      logger.error('lan: failed to load status:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Ticks once a second while a share link is shown, so its remaining
  // validity counts down.
  useEffect(() => {
    if (!invite) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [invite]);

  const handleEnable = async () => {
    setActionLoading(true);
    try {
      // One-click enable: the backend auto-selects a bind address when
      // none is configured, so no need to save settings first.
      await lanApi.enable();
      onToast({ message: t('lanEnabled'), type: 'success' });
      await refresh();
    } catch (e) {
      const detail = (e as Error & { detail?: string }).detail;
      onToast({ message: detail ?? t('lanEnableFailed'), type: 'error' });
      logger.error('lan: enable failed:', e);
    }
    setActionLoading(false);
  };

  const handleDisable = async () => {
    setConfirmDisableOpen(false);
    setActionLoading(true);
    try {
      await lanApi.disable();
      onToast({ message: t('lanDisabledToast'), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanDisableFailed'), type: 'error' });
      logger.error('lan: disable failed:', e);
    }
    setActionLoading(false);
  };

  const handleSaveSettings = async () => {
    setActionLoading(true);
    try {
      await lanApi.updateSettings({
        bind_address: bindAddress || null,
        bind_all_interfaces: bindAll,
        bind_all_confirmed: bindAll,
        port,
      });
      onToast({ message: t('settingsSaved'), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanEnableFailed'), type: 'error' });
      logger.error('lan: settings save failed:', e);
    }
    setActionLoading(false);
  };

  const handleCreateShareLink = async () => {
    setActionLoading(true);
    try {
      const inv = await lanApi.createInvite();
      setInvite(inv);
      setNowMs(Date.now());
      onToast({ message: t('lanShareLinkCreated'), type: 'success' });
    } catch (e) {
      onToast({ message: t('lanShareLinkCreateFailed'), type: 'error' });
      logger.error('lan: invite create failed:', e);
    }
    setActionLoading(false);
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast({ message: t('copiedToClipboard'), type: 'success' });
    } catch (e) {
      logger.warn('lan: clipboard write failed:', e);
      onToast({ message: t('copyFailed'), type: 'error' });
    }
  };

  const handleDownloadCa = async () => {
    try {
      const blob = await lanApi.downloadCa();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'repoharbor-lan-ca.pem';
      a.click();
      URL.revokeObjectURL(url);
      onToast({ message: t('lanCaDownloaded'), type: 'success' });
    } catch (e) {
      onToast({ message: t('lanCaDownloadFailed'), type: 'error' });
      logger.error('lan: CA download failed:', e);
    }
  };

  const handleApprove = async (id: string) => {
    try {
      await lanApi.approvePending(id);
      onToast({ message: t('lanPairingApproved'), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanPairingApproveFailed'), type: 'error' });
      logger.error('lan: approve failed:', e);
    }
  };

  const handleReject = async (id: string) => {
    try {
      await lanApi.rejectPending(id);
      onToast({ message: t('lanPairingRejected'), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanPairingRejectFailed'), type: 'error' });
      logger.error('lan: reject failed:', e);
    }
  };

  const handleRevokeSession = async (id: string) => {
    try {
      await lanApi.revokeSession(id);
      onToast({ message: t('lanSessionRevoked'), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanSessionRevokeFailed'), type: 'error' });
      logger.error('lan: revoke session failed:', e);
    }
  };

  const handleRevokeAll = async () => {
    setConfirmRevokeAllOpen(false);
    try {
      const res = await lanApi.revokeAllSessions();
      onToast({ message: t('lanAllSessionsRevoked').replace('{count}', String(res.revoked_sessions)), type: 'success' });
      await refresh();
    } catch (e) {
      onToast({ message: t('lanRevokeAllFailed'), type: 'error' });
      logger.error('lan: revoke all failed:', e);
    }
  };

  const openRename = (kind: 'session' | 'pending', id: string, current: string) => {
    setRenameTarget({ kind, id, current });
    setRenameValue(current);
  };

  const handleRenameSubmit = async () => {
    if (!renameTarget) return;
    const name = renameValue.trim();
    if (!name) {
      onToast({ message: t('lanRenameEmpty'), type: 'error' });
      return;
    }
    setRenameLoading(true);
    try {
      if (renameTarget.kind === 'session') {
        await lanApi.renameSession(renameTarget.id, name);
      } else {
        await lanApi.renamePending(renameTarget.id, name);
      }
      onToast({ message: t('lanRenamed'), type: 'success' });
      setRenameTarget(null);
      await refresh();
    } catch (e) {
      onToast({ message: t('lanRenameFailed'), type: 'error' });
      logger.error('lan: rename failed:', e);
    }
    setRenameLoading(false);
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  const stoppedReasonText = (() => {
    if (!status?.stopped_by) return null;
    const sb = status.stopped_by;
    if (sb === 'env_off') return t('lanStoppedByEnvOff');
    if (sb === 'host_pause') return t('lanStoppedByHostPause');
    if (sb === 'lan_disabled') return t('lanStoppedByLanDisabled');
    if (sb === 'start_failed') return t('lanStoppedByStartFailed') + (status.last_error ? ` (${status.last_error})` : '');
    return sb;
  })();

  const accessUrl = status?.access_url ?? null;

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <LanIcon color="action" />
        <Typography variant="subtitle2" sx={{ color: 'text.secondary' }}>
          {t('lanAccessSectionTitle')}
        </Typography>
      </Box>

      <Alert severity="warning" sx={{ mb: 2 }}>
        <AlertTitle>{t('lanRiskWarningTitle')}</AlertTitle>
        {t('lanRiskWarningText')}
      </Alert>

      {status && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <Chip
              size="small"
              color={status.listening ? 'success' : status.enabled ? 'warning' : 'default'}
              variant="outlined"
              label={status.listening ? t('lanListening') : status.enabled ? t('lanEnabledNotListening') : t('lanDisabled')}
            />
            <Button size="small" onClick={refresh} startIcon={<RefreshIcon />}>
              {t('refresh')}
            </Button>
          </Box>
          {stoppedReasonText && (
            <Alert severity="info" sx={{ mb: 1 }}>
              {stoppedReasonText}
            </Alert>
          )}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1 }}>
            <Typography variant="caption" color="text.secondary">
              {t('lanSessionsCount')}: {status.sessions_count}
            </Typography>
          </Box>
        </Box>
      )}

      {/* One-click enable / disable buttons */}
      <Box sx={{ mb: 2 }}>
        {!status?.listening ? (
          <Button
            variant="contained"
            color="primary"
            size="large"
            fullWidth
            onClick={handleEnable}
            disabled={actionLoading}
            sx={{ py: 1.5 }}
          >
            {actionLoading ? <CircularProgress size={24} /> : t('lanEnable')}
          </Button>
        ) : (
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button variant="outlined" color="error" size="small" onClick={() => setConfirmDisableOpen(true)} disabled={actionLoading}>
              {t('lanDisable')}
            </Button>
          </Box>
        )}
      </Box>

      {/* Access URL — shown prominently when listening */}
      {status?.listening && accessUrl && (
        <Box sx={{ mb: 2, p: 2, bgcolor: 'success.main', color: 'success.contrastText', borderRadius: 1 }}>
          <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
            {t('lanAccessUrlLabel')}
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body1" sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>
              {accessUrl}
            </Typography>
            <IconButton size="small" onClick={() => copyToClipboard(accessUrl)} sx={{ color: 'inherit' }}>
              <ContentCopyIcon fontSize="small" />
            </IconButton>
          </Box>
          <Typography variant="caption" sx={{ mt: 0.5, display: 'block', opacity: 0.9 }}>
            {t('lanAccessUrlHint')}
          </Typography>
        </Box>
      )}

      {/* Advanced settings (collapsed by default) */}
      <Box sx={{ mb: 2 }}>
        <Button
          size="small"
          onClick={() => setAdvancedOpen(!advancedOpen)}
          endIcon={<ExpandMoreIcon sx={{ transform: advancedOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />}
          sx={{ textTransform: 'none' }}
        >
          {t('lanAdvancedSettings')}
        </Button>
        <Collapse in={advancedOpen} unmountOnExit>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1, pl: 1 }}>
            <Typography variant="caption" color="text.secondary">
              {t('lanAdvancedSettingsHint')}
            </Typography>
            <TextField
              size="small"
              label={t('lanBindAddress')}
              value={bindAddress}
              onChange={e => setBindAddress(e.target.value)}
              placeholder="0.0.0.0"
              helperText={t('lanBindAddressHint')}
            />
            <TextField
              size="small"
              type="number"
              label={t('lanPort')}
              value={port}
              onChange={e => setPort(Number(e.target.value) || 8428)}
              inputProps={{ min: 1, max: 65535 }}
            />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Switch
                size="small"
                checked={bindAll}
                onChange={(_, checked) => {
                  if (checked) {
                    setConfirmBindAllOpen(true);
                  } else {
                    setBindAll(false);
                  }
                }}
              />
              <Typography variant="body2">{t('lanBindAllInterfaces')}</Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button variant="outlined" size="small" onClick={handleSaveSettings} disabled={actionLoading}>
                {t('save')}
              </Button>
            </Box>
            {interfaces.length > 0 && (
              <Box sx={{ mt: 0.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
                  {t('lanInterfaces')}:
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                  {interfaces.map(iface => (
                    <Chip
                      key={iface.address}
                      size="small"
                      variant={iface.recommended ? 'filled' : 'outlined'}
                      color={iface.recommended ? 'primary' : iface.in_san ? 'success' : 'warning'}
                      label={iface.address + (iface.recommended ? ' ★' : '') + (iface.in_san ? '' : ' (!)')}
                    />
                  ))}
                </Box>
              </Box>
            )}
            {pending.length > 0 && (
              <Box sx={{ mt: 1.5 }}>
                <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
                  {t('lanPendingList')}:
                </Typography>
                <Alert severity="info" sx={{ mb: 1 }}>
                  {t('lanDeviceNameForgedHint')}
                </Alert>
                {disambiguateNames(pending).map(req => {
                  const secondary = buildSecondaryLine(req.client, req.peer_ip, null, null);
                  return (
                    <Box key={req.id} sx={{ p: 1, mb: 0.5, bgcolor: 'action.hover', borderRadius: 1 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {req.display_name}
                        </Typography>
                        <Chip size="small" variant="outlined" label={'#' + req.invite_seq} />
                        <Chip
                          size="small"
                          color={req.state === 'pending' ? 'warning' : req.state === 'approved' ? 'success' : 'error'}
                          variant="outlined"
                          label={req.state}
                        />
                        <IconButton size="small" onClick={() => openRename('pending', req.id, req.device_name)} aria-label={t('lanRename')}>
                          <EditIcon fontSize="small" />
                        </IconButton>
                        {req.state === 'pending' && (
                          <>
                            <Button size="small" variant="contained" color="success" onClick={() => handleApprove(req.id)}>
                              {t('lanApprove')}
                            </Button>
                            <Button size="small" variant="outlined" color="error" onClick={() => handleReject(req.id)}>
                              {t('lanReject')}
                            </Button>
                          </>
                        )}
                      </Box>
                      {secondary && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                          {secondary}
                        </Typography>
                      )}
                    </Box>
                  );
                })}
              </Box>
            )}
          </Box>
        </Collapse>
      </Box>

      {status?.listening && (
        <>
      <Divider sx={{ my: 2 }} />

      <Box sx={{ mb: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanCertSection')}</Typography>
        <Alert severity="info" sx={{ mb: 1 }}>
          {t('lanCertWarningHint')}
        </Alert>
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={handleDownloadCa}>
            {t('lanDownloadCa')}
          </Button>
        </Box>
      </Box>

      <Divider sx={{ my: 2 }} />
      <Box sx={{ mb: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanInvites')}</Typography>
        <Button variant="contained" size="small" onClick={handleCreateShareLink} disabled={actionLoading}>
          {t('lanCreateShareLink')}
        </Button>
        {invite && (
          <Box sx={{ mt: 1, p: 1.5, bgcolor: 'action.hover', borderRadius: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <Typography variant="body2" sx={{ fontFamily: 'monospace', wordBreak: 'break-all', flex: 1 }}>
                {invite.share_url ?? invite.code}
              </Typography>
              <IconButton size="small" onClick={() => copyToClipboard(invite.share_url ?? invite.code)}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {t('lanShareLinkValidFor').replace('{time}', shareLinkRemaining(invite.expires_at, nowMs))}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
              {t('lanShareLinkHint')}
            </Typography>
          </Box>
        )}
      </Box>

      {sessions.length > 0 && (
        <>
          <Divider sx={{ my: 2 }} />
          <Box sx={{ mb: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
              <Typography variant="subtitle2">{t('lanSessions')}</Typography>
              <Button size="small" variant="outlined" color="error" onClick={() => setConfirmRevokeAllOpen(true)}>
                {t('lanRevokeAllSessions')}
              </Button>
            </Box>
            {disambiguateNames(sessions).map(sess => {
              const secondary = buildSecondaryLine(sess.client, sess.peer_ip, sess.hostname, sess.user_name);
              return (
                <Box key={sess.id} sx={{ p: 1, mb: 0.5, bgcolor: 'action.hover', borderRadius: 1 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {sess.display_name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {new Date(sess.issued_at).toLocaleString()}
                    </Typography>
                    <IconButton size="small" onClick={() => openRename('session', sess.id, sess.device_name)} aria-label={t('lanRename')}>
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <Button size="small" variant="outlined" color="error" onClick={() => handleRevokeSession(sess.id)}>
                      {t('lanRevokeSession')}
                    </Button>
                  </Box>
                  {secondary && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25 }}>
                      {secondary}
                    </Typography>
                  )}
                </Box>
              );
            })}
          </Box>
        </>
      )}
        </>
      )}

      <Dialog open={confirmBindAllOpen} onClose={() => setConfirmBindAllOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('lanBindAllConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('lanBindAllConfirmText')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmBindAllOpen(false)}>{t('cancel')}</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => { setBindAll(true); setConfirmBindAllOpen(false); }}
          >
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmDisableOpen} onClose={() => setConfirmDisableOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('lanDisableTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('lanDisableConfirmText')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDisableOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={handleDisable}>
            {t('lanDisable')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmRevokeAllOpen} onClose={() => setConfirmRevokeAllOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('lanRevokeAllTitle')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">{t('lanRevokeAllConfirmText')}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmRevokeAllOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={handleRevokeAll}>
            {t('lanRevokeAllSessions')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={renameTarget !== null} onClose={() => setRenameTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('lanRenameTitle')}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            size="small"
            value={renameValue}
            onChange={e => setRenameValue(e.target.value)}
            inputProps={{ maxLength: 64 }}
            disabled={renameLoading}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameTarget(null)} disabled={renameLoading}>{t('cancel')}</Button>
          <Button variant="contained" onClick={handleRenameSubmit} disabled={renameLoading}>
            {renameLoading ? <CircularProgress size={20} /> : t('save')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
