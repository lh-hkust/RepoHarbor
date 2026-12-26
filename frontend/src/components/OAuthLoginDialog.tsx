import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Link as MuiLink,
  Typography,
} from '@mui/material';
import CheckOutlined from '@mui/icons-material/CheckOutlined';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
import { api, isNotFoundError } from '../api';
import type {
  OAuthDeviceFallback,
  OAuthDeviceStart,
  OAuthPollAnswer,
  OAuthStartAnswer,
  OAuthWebStart,
  PlatformAccount,
} from '../domain';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';
import { platformDisplayName } from '../utils/format';

/**
 * The milliseconds between two polls of a login session — a fixed five
 * seconds for the browser flow, and the fallback of the device flow. A
 * `pending` poll answer may carry an `interval` (in seconds) the server
 * suggests the client wait before the next poll — a `slow_down` the
 * server heeded — and the client follows it by waiting it. Five is the
 * pace the server's own sessions start with; it holds until a poll
 * answer (or the device start) names another.
 */
const POLL_INTERVAL_MS = 5_000;

/** The start answer of the browser flow: it names the page the browser is sent to. */
function isWebStart(answer: OAuthStartAnswer): answer is OAuthWebStart {
  return 'authorize_url' in answer;
}

/** The start answer that sends the login to the device flow: the server cannot take the browser back. */
function isDeviceFallback(answer: OAuthStartAnswer): answer is OAuthDeviceFallback {
  return 'fallback_to_device' in answer && answer.fallback_to_device === true;
}

/** The start answer of the device flow: it names the code the user types. */
function isDeviceStart(answer: OAuthStartAnswer): answer is OAuthDeviceStart {
  return 'user_code' in answer;
}

/** An account of a poll answer, checked the way the account hook checks one. */
function isAccount(value: unknown): value is PlatformAccount {
  if (value === null || typeof value !== 'object') return false;
  const { id, login } = value as { id?: unknown; login?: unknown };
  return typeof id === 'string' && typeof login === 'string';
}

/** The message of an error, when it carries one a reader can use. */
function errorDetail(error: unknown): string | undefined {
  return error instanceof Error && error.message !== '' ? error.message : undefined;
}

/**
 * The old way to copy, for a browser that offers no clipboard API — an
 * insecure context, such as the app opened through a LAN address. The
 * code is put into a textarea the reader never sees, selected, and copied
 * by `execCommand`. `false` when that way failed too.
 */
function copyBySelection(text: string): boolean {
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  // Out of the reader's sight, but on the page, so that it can be selected.
  helper.style.position = 'fixed';
  helper.style.left = '-9999px';
  document.body.appendChild(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  document.body.removeChild(helper);
  return copied;
}

/** The milliseconds between two polls of a device session: the interval its start answered, or the fixed one when it carried none. */
function devicePollMs(start: OAuthDeviceStart): number {
  const seconds = Number(start.interval);
  return Number.isFinite(seconds) && seconds >= 1 ? seconds * 1_000 : POLL_INTERVAL_MS;
}

/**
 * The interval a `pending` poll answer suggests the client wait before the
 * next poll, in milliseconds. Reads the answer's `interval` (in seconds)
 * and clamps it to a sane range; falls back to the last interval the
 * session kept when the answer carried none or an invalid one. A
 * `slow_down` the server heeded raises the interval; the client follows it.
 */
function pollIntervalMs(answer: OAuthPollAnswer, fallbackMs: number): number {
  const seconds = Number(answer.interval);
  return Number.isFinite(seconds) && seconds >= 1 ? seconds * 1_000 : fallbackMs;
}

/** Where the login of the dialog stands. */
type OAuthPhase =
  | { kind: 'starting' }
  | { kind: 'web'; session_id: string; authorize_url: string }
  | { kind: 'device'; session_id: string; user_code: string; verification_uri: string; poll_ms: number }
  | { kind: 'expired' }
  | { kind: 'denied' }
  | { kind: 'error'; detail?: string };

/**
 * The multi-account guidance of a waiting page, shown when the platform
 * already holds an added account: the ways to reach another account than
 * the one the browser is signed in as — sign out, a private window, or
 * the username field of the section above the dialog. The logins spell
 * out which accounts are already in, so the reader knows what not to add
 * twice.
 */
function SwitchHint({ logins }: { logins: readonly string[] }) {
  const { t } = useConfig();
  // The flows of this dialog are GitHub's own, so the platform the hint
  // names is GitHub's.
  return (
    <Alert severity="info" sx={{ mt: 1.5 }}>
      {t('platformAccountOAuthSwitchHint')
        .replace('{platform}', () => platformDisplayName('github'))
        .replace('{existing_login}', () => logins.join(', '))}
    </Alert>
  );
}

export interface OAuthLoginDialogProps {
  /**
   * Stops the login and closes the dialog: the user pressed Cancel. The
   * session is left alone — the server lets it expire on its own.
   */
  onCancel: () => void;
  /** Reports the account a finished login added; the dialog closes with it. */
  onFinished: (account: PlatformAccount) => void;
  /**
   * The GitHub username the authorize page should ask for — the section's
   * optional field, the way to add a second account while the browser is
   * signed in as the first. Empty or undefined sends no hint.
   */
  login?: string;
  /**
   * The logins of the accounts already added on the platform of this
   * login. While the dialog waits, a non-empty list turns into the hint
   * that tells the reader how to reach another account instead of the one
   * the browser is signed in as.
   */
  existingLogins?: readonly string[];
}

/**
 * The sign-in with GitHub: the OAuth login behind the "Sign in with
 * GitHub" button of the accounts section.
 *
 * The dialog owns the whole login. It starts the flow the server can take
 * — the browser flow, which falls back to the device flow when the server
 * cannot take the browser back — opens the page the user has to act on,
 * and polls the session until it stands somewhere final. Cancel stops the
 * polls and leaves the session to the server's own expiry; Retry starts
 * the whole login over. The section closes the dialog once a login
 * succeeded and refreshes the accounts itself.
 */
export function OAuthLoginDialog({ onCancel, onFinished, login, existingLogins }: OAuthLoginDialogProps) {
  const { t } = useConfig();
  // The run number of the login: every retry takes the next one, and every
  // state below belongs to the run that set it.
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<OAuthPhase>({ kind: 'starting' });
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  // The parent's callback may change between renders; the login must not
  // restart with it, so it is read through the ref that always holds the
  // latest one.
  const finishedRef = useRef(onFinished);
  useEffect(() => {
    finishedRef.current = onFinished;
  });

  // The login hint is read through a ref for the same reason: the section
  // owns the field, and a value that changes mid-login must not restart
  // the flow the run already started with.
  const loginRef = useRef(login);
  useEffect(() => {
    loginRef.current = login;
  });

  // The stopper of the running login, so Cancel stops the polls the moment
  // it is pressed; the unmount that follows only sweeps up the rest.
  const stopRef = useRef<(() => void) | null>(null);
  const cancelLogin = (): void => {
    stopRef.current?.();
    onCancel();
  };

  useEffect(() => {
    // Every run stops here: the polls of the last run must not leak into
    // the next one, nor outlive a closed dialog.
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = (): void => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
    stopRef.current = stop;

    const fail = (detail?: string): void => {
      if (!cancelled) setPhase({ kind: 'error', detail });
    };

    // The login hint this run carries: the username the section's field
    // held when the run began — read once, so a value that changes behind
    // the modal cannot restart the flow — and no hint at all when the
    // field is blank; the empty string and the missing value are the same
    // to the start request.
    const login = loginRef.current?.trim() || undefined;

    const schedule = (sessionId: string, pollMs: number): void => {
      timer = setTimeout(() => void pollSession(sessionId, pollMs), pollMs);
    };

    const pollSession = async (sessionId: string, pollMs: number): Promise<void> => {
      if (cancelled) return;
      let answer: OAuthPollAnswer;
      try {
        answer = await api.oauthPoll(sessionId);
      } catch (error) {
        if (cancelled) return;
        if (isNotFoundError(error)) {
          // The session is gone — the server restarted, or another poll
          // read its final answer first. Nothing is left to poll.
          logger.warn('oauth: the polled session is gone:', error);
          fail(errorDetail(error));
          return;
        }
        // A failed poll may pass — the network may recover while the
        // session lives — so the next tick tries again. The session's own
        // lifetime bounds the retries.
        logger.warn('oauth: a poll failed, trying again at the next interval:', error);
        schedule(sessionId, pollMs);
        return;
      }
      if (cancelled) return;
      switch (answer.status) {
        case 'pending':
          // A `pending` answer may carry an `interval` the server suggests the
          // client wait before the next poll — a `slow_down` the server heeded.
          // Follow it; when the answer carries none or an invalid one, keep the
          // interval the session keeps so far.
          schedule(sessionId, pollIntervalMs(answer, pollMs));
          return;
        case 'success':
          if (isAccount(answer.account)) {
            finishedRef.current(answer.account);
            return;
          }
          logger.warn('oauth: the poll answer carried no account');
          fail();
          return;
        case 'expired':
          setPhase({ kind: 'expired' });
          return;
        case 'denied':
          setPhase({ kind: 'denied' });
          return;
        case 'error':
          setPhase({ kind: 'error', detail: answer.message });
          return;
        default: {
          // An answer outside the contract — a status this dialog knows
          // nothing about. It fails the login rather than leaving the
          // user waiting on a login that never says anything again.
          logger.warn('oauth: the poll answer named an unknown status:', answer.status);
          fail();
          return;
        }
      }
    };

    const startDevice = async (): Promise<void> => {
      let start: OAuthStartAnswer;
      try {
        // The device flow carries the hint along for the shared request
        // shape; GitHub's device page reads no login parameter, so the
        // switch hint below is what tells the user the other ways.
        start = await api.oauthStart('device', login);
      } catch (error) {
        if (!cancelled) {
          logger.warn('oauth: the device flow could not start:', error);
          fail(errorDetail(error));
        }
        return;
      }
      if (cancelled) return;
      if (!isDeviceStart(start)) {
        logger.warn('oauth: the device start answer named no device code');
        fail();
        return;
      }
      const pollMs = devicePollMs(start);
      setPhase({
        kind: 'device',
        session_id: start.session_id,
        user_code: start.user_code,
        verification_uri: start.verification_uri,
        poll_ms: pollMs,
      });
      window.open(start.verification_uri, '_blank', 'noopener,noreferrer');
      schedule(start.session_id, pollMs);
    };

    const run = async (): Promise<void> => {
      setCopied(false);
      setCopyFailed(false);
      setPhase({ kind: 'starting' });
      try {
        // The login hint, when the section's field holds one, asks the
        // authorize page for that account — the second-account way in.
        const start = await api.oauthStart('web', login);
        if (cancelled) return;
        if (isDeviceFallback(start)) {
          // The browser cannot be sent back to this server, so the login
          // runs the device flow instead.
          await startDevice();
          return;
        }
        if (!isWebStart(start)) {
          logger.warn('oauth: the start answer named neither flow');
          fail();
          return;
        }
        setPhase({ kind: 'web', session_id: start.session_id, authorize_url: start.authorize_url });
        window.open(start.authorize_url, '_blank', 'noopener,noreferrer');
        schedule(start.session_id, POLL_INTERVAL_MS);
      } catch (error) {
        if (!cancelled) {
          logger.warn('oauth: the sign-in could not start:', error);
          fail(errorDetail(error));
        }
      }
    };

    void run();

    return stop;
  }, [attempt]);

  // The code the device flow shows; nothing to copy in any other phase.
  const userCode = phase.kind === 'device' ? phase.user_code : '';
  const copyCode = (): void => {
    const markCopied = (): void => {
      setCopied(true);
      setCopyFailed(false);
    };
    const markCopyFailed = (): void => {
      setCopied(false);
      setCopyFailed(true);
    };
    const copyTheOldWay = (): void => {
      if (copyBySelection(userCode)) markCopied();
      else markCopyFailed();
    };
    // Both optionals on purpose: a context the browser keeps insecure — or
    // a jsdom that offers no clipboard at all — leaves either missing.
    const writeText = navigator.clipboard?.writeText?.bind(navigator.clipboard);
    if (writeText === undefined) {
      copyTheOldWay();
      return;
    }
    void writeText(userCode).then(
      markCopied,
      () => {
        // The async clipboard refused — a permission, or a page the
        // browser keeps it from: the old way still stands.
        copyTheOldWay();
      },
    );
  };

  // A phase the Retry button answers; every other one the Cancel alone.
  const retryable = phase.kind === 'expired' || phase.kind === 'denied' || phase.kind === 'error';

  return (
    <Dialog open onClose={cancelLogin} maxWidth="sm" fullWidth>
      <DialogTitle>{t('platformAccountOAuthTitle')}</DialogTitle>
      <DialogContent>
        {phase.kind === 'starting' && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
            <CircularProgress size={18} />
            <Typography variant="body2" color="text.secondary">
              {t('platformAccountOAuthStarting')}
            </Typography>
          </Box>
        )}
        {phase.kind === 'web' && (
          <>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
              <CircularProgress size={18} />
              <Typography variant="body2">{t('platformAccountOAuthWaitingWeb')}</Typography>
            </Box>
            {/* The way back for a popup blocker: the page the browser was
                sent to, as a link. */}
            <MuiLink
              href={phase.authorize_url}
              target="_blank"
              rel="noopener noreferrer"
              underline="hover"
              variant="body2"
            >
              {t('platformAccountOAuthAuthorizeAgain')}
            </MuiLink>
            {/* The guidance for the reader after a second account, when an
                account of the platform is already in. */}
            {existingLogins !== undefined && existingLogins.length > 0 && (
              <SwitchHint logins={existingLogins} />
            )}
          </>
        )}
        {phase.kind === 'device' && (
          <>
            <Typography variant="body2">{t('platformAccountOAuthDeviceHint')}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, my: 1.5, flexWrap: 'wrap' }}>
              {/* The code in the accessible name with its label: a label
                  alone would keep the reader from hearing the code. */}
              <Typography
                aria-label={`${t('platformAccountOAuthDeviceCode')} ${phase.user_code}`}
                sx={{
                  fontFamily: 'ui-monospace, monospace',
                  fontSize: '2rem',
                  fontWeight: 700,
                  letterSpacing: '0.08em',
                  lineHeight: 1.2,
                }}
              >
                {phase.user_code}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                onClick={copyCode}
                startIcon={copied ? <CheckOutlined /> : <ContentCopyOutlined />}
              >
                {copied ? t('platformAccountOAuthCodeCopied') : t('platformAccountOAuthCopyCode')}
              </Button>
            </Box>
            {copyFailed && (
              <Typography variant="caption" color="error">
                {t('platformAccountOAuthCopyFailed')}
              </Typography>
            )}
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 0.5 }}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => window.open(phase.verification_uri, '_blank', 'noopener,noreferrer')}
              >
                {t('platformAccountOAuthOpenDevicePage')}
              </Button>
              {/* The address spelled out, for a device that cannot follow
                  the button: the flow exists for exactly that case. */}
              <Typography variant="caption" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
                {phase.verification_uri}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }}>
              <CircularProgress size={18} />
              <Typography variant="body2">{t('platformAccountOAuthWaitingDevice')}</Typography>
            </Box>
            {/* The same guidance the web flow shows, with the code page in
                its place: the device page reads no username parameter. */}
            {existingLogins !== undefined && existingLogins.length > 0 && (
              <SwitchHint logins={existingLogins} />
            )}
          </>
        )}
        {phase.kind === 'expired' && <Alert severity="warning">{t('platformAccountOAuthExpired')}</Alert>}
        {phase.kind === 'denied' && <Alert severity="warning">{t('platformAccountOAuthDenied')}</Alert>}
        {phase.kind === 'error' && (
          <Alert severity="error">
            {t('platformAccountOAuthFailed')}
            {phase.detail !== undefined && (
              <Typography variant="caption" component="div" sx={{ wordBreak: 'break-word' }}>
                {phase.detail}
              </Typography>
            )}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={cancelLogin}>{t('cancel')}</Button>
        {retryable && (
          <Button variant="contained" onClick={() => setAttempt((value) => value + 1)}>
            {t('retry')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
