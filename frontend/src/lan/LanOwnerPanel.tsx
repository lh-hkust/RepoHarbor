import { useState, useEffect, useCallback } from 'react';
import {
  Box, Typography, Button, Alert, AlertTitle, CircularProgress,
  TextField, Switch, Dialog, DialogTitle, DialogContent, DialogActions,
  IconButton, Chip, Divider,
} from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import RefreshIcon from '@mui/icons-material/Refresh';
import LanIcon from '@mui/icons-material/Lan';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';
import {
  lanApi,
  type LanStatusResponse,
  type LanInterface,
  type CreateInviteResponse,
  type PendingRequestSummary,
  type SessionSummary,
} from './lanApi';

interface LanOwnerPanelProps {
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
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
  const [bindAddress, setBindAddress] = useState<string>('');
  const [bindAll, setBindAll] = useState(false);
  const [port, setPort] = useState<number>(8428);
  const [confirmBindAllOpen, setConfirmBindAllOpen] = useState(false);
  const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
  const [confirmRevokeAllOpen, setConfirmRevokeAllOpen] = useState(false);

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

  const handleEnable = async () => {
    setActionLoading(true);
    try {
      // Persist the current settings before enabling so the backend does
      // not reject the enable call for a missing bind target.
      await lanApi.updateSettings({
        bind_address: bindAddress || null,
        bind_all_interfaces: bindAll,
        bind_all_confirmed: bindAll,
        port,
      });
      const res = await lanApi.enable();
      onToast({ message: t('lanEnabled'), type: 'success' });
      if (res.cert_fingerprint_sha256) {
        onToast({ message: t('lanCertFingerprint') + ': ' + res.cert_fingerprint_sha256.slice(0, 16) + '...', type: 'info' });
      }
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

  const handleCreateInvite = async () => {
    setActionLoading(true);
    try {
      const inv = await lanApi.createInvite();
      setInvite(inv);
      onToast({ message: t('lanInviteCreated'), type: 'success' });
    } catch (e) {
      onToast({ message: t('lanInviteCreateFailed'), type: 'error' });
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
          {status.cert_fingerprint_sha256 && (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}>
              <Typography variant="caption" color="text.secondary">
                {t('lanCertFingerprint')}:
              </Typography>
              <Typography variant="caption" sx={{ fontFamily: 'monospace' }}>
                {status.cert_fingerprint_sha256.slice(0, 32) + '...'}
              </Typography>
              <IconButton size="small" onClick={() => copyToClipboard(status.cert_fingerprint_sha256 || '')}>
                <ContentCopyIcon fontSize="small" />
              </IconButton>
            </Box>
          )}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mb: 1 }}>
            <Typography variant="caption" color="text.secondary">
              {t('lanSessionsCount')}: {status.sessions_count}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t('lanPendingCount')}: {status.pending_count}
            </Typography>
          </Box>
        </Box>
      )}

      {/* Settings form is always available so the user can configure a bind
          target before enabling LAN access. */}
      <Box sx={{ mb: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanSettings')}</Typography>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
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
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {!status?.listening && (
              <Button
                variant="contained"
                size="small"
                onClick={handleEnable}
                disabled={actionLoading || (!bindAddress && !bindAll)}
              >
                {actionLoading ? <CircularProgress size={20} /> : t('lanEnable')}
              </Button>
            )}
            {status?.listening && (
              <>
                <Button variant="outlined" size="small" onClick={handleSaveSettings} disabled={actionLoading}>
                  {t('save')}
                </Button>
                <Button variant="outlined" color="error" size="small" onClick={() => setConfirmDisableOpen(true)} disabled={actionLoading}>
                  {t('lanDisable')}
                </Button>
              </>
            )}
          </Box>
          {!status?.listening && !bindAddress && !bindAll && (
            <Alert severity="info" sx={{ mt: 0.5 }}>
              {t('lanBindTargetRequiredHint')}
            </Alert>
          )}
        </Box>
      </Box>

      {status?.listening && (
        <>
      <Divider sx={{ my: 2 }} />

      {interfaces.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
                {t('lanInterfaces')}:
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {interfaces.map(iface => (
                  <Chip
                    key={iface.address}
                    size="small"
                    variant="outlined"
                    label={iface.address + (iface.in_san ? '' : ' (!)')}
                    color={iface.in_san ? 'success' : 'warning'}
                  />
                ))}
              </Box>
            </Box>
          )}

          <Divider sx={{ my: 2 }} />
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanCertSection')}</Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <Button variant="outlined" size="small" startIcon={<DownloadIcon />} onClick={handleDownloadCa}>
                {t('lanDownloadCa')}
              </Button>
              {status?.cert_fingerprint_sha256 && (
                <Button variant="outlined" size="small" startIcon={<ContentCopyIcon />} onClick={() => copyToClipboard(status.cert_fingerprint_sha256 || '')}>
                  {t('lanCopyFingerprint')}
                </Button>
              )}
            </Box>
          </Box>

          <Divider sx={{ my: 2 }} />
          <Box sx={{ mb: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanInvites')}</Typography>
            <Button variant="outlined" size="small" onClick={handleCreateInvite} disabled={actionLoading}>
              {t('lanCreateInvite')}
            </Button>
            {invite && (
              <Box sx={{ mt: 1, p: 1, bgcolor: 'action.hover', borderRadius: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>
                  {invite.code}
                </Typography>
                <IconButton size="small" onClick={() => copyToClipboard(invite.code)}>
                  <ContentCopyIcon fontSize="small" />
                </IconButton>
              </Box>
            )}
          </Box>

          {pending.length > 0 && (
            <>
              <Divider sx={{ my: 2 }} />
              <Box sx={{ mb: 2 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('lanPendingList')}</Typography>
                <Alert severity="info" sx={{ mb: 1 }}>
                  {t('lanDeviceNameForgedHint')}
                </Alert>
                {pending.map(req => (
                  <Box key={req.id} sx={{ p: 1, mb: 0.5, bgcolor: 'action.hover', borderRadius: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {req.device_name}
                      </Typography>
                      <Chip size="small" variant="outlined" label={req.peer_ip} />
                      <Chip size="small" variant="outlined" label={'#' + req.invite_seq} />
                      <Chip
                        size="small"
                        color={req.state === 'pending' ? 'warning' : req.state === 'approved' ? 'success' : 'error'}
                        variant="outlined"
                        label={req.state}
                      />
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
                  </Box>
                ))}
              </Box>
            </>
          )}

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
                {sessions.map(sess => (
                  <Box key={sess.id} sx={{ p: 1, mb: 0.5, bgcolor: 'action.hover', borderRadius: 1, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {sess.device_name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {new Date(sess.issued_at).toLocaleString()}
                    </Typography>
                    <Button size="small" variant="outlined" color="error" onClick={() => handleRevokeSession(sess.id)}>
                      {t('lanRevokeSession')}
                    </Button>
                  </Box>
                ))}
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
    </Box>
  );
}
