import { Fragment, useId, useState } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  Link as MuiLink,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import GitHub from '@mui/icons-material/GitHub';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { PlatformAccount } from '../domain';
import { usePlatformAccounts } from '../hooks/usePlatformAccounts';
import type { ToastType } from './Toast';
import { EmptyState } from './shared/EmptyState';
import { getAccountErrorMessageKey, getAccountErrorRetrySeconds } from '../utils/accountErrors';
import type { TranslateFn } from '../utils/errorMapping';
import { platformDisplayName } from '../utils/format';
import { OAuthLoginDialog } from './OAuthLoginDialog';

export interface PlatformAccountsSectionProps {
  onToast: (toast: { message: string; type: ToastType }) => void;
}

/** Where GitHub creates a fine-grained personal access token. */
const TOKEN_CREATE_URL = 'https://github.com/settings/personal-access-tokens/new';

/**
 * The colors the fallback initial of a login can take: twelve hues evenly
 * spaced around the color wheel, each held to the repo's rule for white
 * text on a colored chip — HSL with S ≥ 40% and L ≤ 45% (the sidebar
 * navigation standard), with the lightness at 27% so that even the
 * lightest hue of the wheel (yellow, 60°) clears WCAG AA's 4.5:1 against
 * the white initial.
 */
export const AVATAR_FALLBACK_COLORS = [
  'hsl(0, 70%, 27%)', 'hsl(30, 70%, 27%)', 'hsl(60, 70%, 27%)', 'hsl(90, 70%, 27%)',
  'hsl(120, 70%, 27%)', 'hsl(150, 70%, 27%)', 'hsl(180, 70%, 27%)', 'hsl(210, 70%, 27%)',
  'hsl(240, 70%, 27%)', 'hsl(270, 70%, 27%)', 'hsl(300, 70%, 27%)', 'hsl(330, 70%, 27%)',
] as const;

/**
 * The fallback color of a login: a stable hash of the login picks one of
 * the palette colors, so the same login keeps its color across renders and
 * different accounts usually differ, even when every avatar falls back.
 */
export function avatarFallbackColor(login: string): string {
  let hash = 0;
  for (let index = 0; index < login.length; index += 1) {
    hash = (hash * 31 + login.charCodeAt(index)) >>> 0;
  }
  return AVATAR_FALLBACK_COLORS[hash % AVATAR_FALLBACK_COLORS.length];
}

/**
 * The copy for a failed account request, taken from the shared mapping so
 * this section never inspects error codes itself. The translation decides
 * whether it carries a wait: only a `{seconds}` in the translated text is
 * replaced, whichever key produced it.
 */
function accountErrorText(t: TranslateFn, error: unknown): string {
  const text = t(getAccountErrorMessageKey(error));
  if (!text.includes('{seconds}')) return text;
  const seconds = getAccountErrorRetrySeconds(error);
  return seconds === undefined ? text : text.replace('{seconds}', () => String(seconds));
}

/**
 * True for the failures that mean the token itself cannot be used — the
 * platform rejected it, or it lacks the read permissions. The form forgets
 * such a token. Every other failure (no connection, rate limit, an unknown
 * error) keeps it, because the same token is worth another attempt.
 */
function tokenRejected(error: unknown): boolean {
  const key = getAccountErrorMessageKey(error);
  return key === 'errorCodeAccountInvalidToken' || key === 'errorCodeAccountPermissions';
}

/**
 * True for the one failure a new token can fix on the spot: the platform
 * accepted it, but it lacks the read permissions. Only this one carries the
 * link to the token creation page.
 */
function permissionsRejected(error: unknown): boolean {
  return getAccountErrorMessageKey(error) === 'errorCodeAccountPermissions';
}

/**
 * The link to GitHub's page for creating a fine-grained token: opens in a
 * new tab, told nothing about where it came from. Next to the token hint it
 * shows the way to a token; behind a permission failure it starts the fix.
 */
function TokenCreateLink() {
  const { t } = useConfig();
  return (
    <MuiLink
      href={TOKEN_CREATE_URL}
      target="_blank"
      rel="noopener noreferrer"
      underline="hover"
      variant="body2"
      sx={{ ml: 0.5 }}
    >
      {t('platformAccountTokenCreateLink')}
    </MuiLink>
  );
}

/** The first letter of a login, for an account without a usable avatar. */
function loginInitial(login: string): string {
  return login.trim().charAt(0).toUpperCase() || '?';
}

/** The time an account was last verified at, in the reader's local format. */
function verifiedTime(value: string): string | null {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

/**
 * The account's picture from the platform, loaded by the server's avatar
 * proxy so the browser never has to reach the platform's image host itself.
 * Until the picture fails it is the proxied image, requested only when it
 * scrolls into view; a missing or broken one becomes the initial of the
 * login on a color picked from the login's hash, so a broken image is
 * never shown and two accounts without a picture stay apart. The login is
 * written right next to it, which is why the avatar is hidden from screen
 * readers.
 */
function AccountAvatar({ account }: { account: PlatformAccount }) {
  const [failed, setFailed] = useState(false);
  return (
    <Avatar
      aria-hidden
      sx={{
        width: 40,
        height: 40,
        flexShrink: 0,
        bgcolor: avatarFallbackColor(account.login),
        color: '#fff',
        '& img': { width: '100%', height: '100%', objectFit: 'cover' },
      }}
    >
      {account.avatar_url && !failed ? (
        <img
          src={api.platformAccountAvatarUrl(account.id)}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      ) : (
        loginInitial(account.login)
      )}
    </Avatar>
  );
}

interface AccountRowProps {
  account: PlatformAccount;
  verifying: boolean;
  removing: boolean;
  onVerify: (account: PlatformAccount) => void;
  onRemove: (account: PlatformAccount) => void;
}

function AccountRow({ account, verifying, removing, onVerify, onRemove }: AccountRowProps) {
  const { t } = useConfig();
  const name = account.display_name?.trim() || account.login;
  const verifiedAt = verifiedTime(account.last_verified_at ?? '');
  // Verifying and removing the same account exclude each other: while one of
  // them runs, neither can be started, so their answers cannot overtake each other.
  const busy = verifying || removing;
  const details = [
    // The login stays visible when the display name already shows something else.
    ...(name !== account.login ? [account.login] : []),
    verifiedAt === null
      ? t('platformAccountNeverVerified')
      : t('platformAccountVerifiedAt').replace('{time}', () => verifiedAt),
  ];
  // The two tags of the name area: the platform the account lives on, and
  // the kind of identity it is. Both say at a glance what the row holds.
  const tags = [
    { key: `platform:${account.platform}`, label: platformDisplayName(account.platform) },
    {
      key: `type:${account.account_type}`,
      label: t(
        account.account_type === 'organization'
          ? 'platformAccountTypeOrganization'
          : 'platformAccountTypeUser',
      ),
    },
  ];

  return (
    <Box
      component="li"
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        flexWrap: 'wrap',
        p: 1,
        bgcolor: 'action.hover',
        borderRadius: 1,
        border: 1,
        borderColor: 'divider',
      }}
    >
      <AccountAvatar key={account.avatar_url ?? ''} account={account} />
      <Box sx={{ flex: '1 1 12rem', minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
          {account.profile_url ? (
            <MuiLink
              href={account.profile_url}
              target="_blank"
              rel="noopener noreferrer"
              underline="hover"
              variant="body1"
              sx={{ display: 'inline-block', fontWeight: 600, wordBreak: 'break-all' }}
            >
              {name}
            </MuiLink>
          ) : (
            <Typography variant="body1" sx={{ fontWeight: 600, wordBreak: 'break-all' }}>
              {name}
            </Typography>
          )}
          {tags.map((tag) => (
            <Chip key={tag.key} size="small" variant="outlined" label={tag.label} />
          ))}
        </Box>
        <Typography variant="caption" component="div" color="text.secondary" sx={{ wordBreak: 'break-all' }}>
          {details.map((detail, index) => (
            <Fragment key={`${index}:${detail}`}>
              {index > 0 && ' · '}
              <span>{detail}</span>
            </Fragment>
          ))}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, ml: 'auto' }}>
        <Button
          size="small"
          variant="outlined"
          onClick={() => onVerify(account)}
          disabled={busy}
          aria-busy={verifying}
          startIcon={verifying ? <CircularProgress size={18} color="inherit" /> : null}
        >
          {t('platformAccountReverify')}
        </Button>
        <Button size="small" color="error" onClick={() => onRemove(account)} disabled={busy} aria-busy={removing}>
          {t('platformAccountRemove')}
        </Button>
      </Box>
    </Box>
  );
}

/**
 * The account management of the settings page's sync tab (contract §6 T3):
 * the accounts whose starred and watched lists can be imported.
 *
 * Everything here is saved the moment it is done, so the section takes no
 * part in the "unsaved changes" state of the page around it. Copy for a failed
 * request comes from `getAccountErrorMessageKey`; the token lives in the
 * password field and in the request body only.
 */
export function PlatformAccountsSection({ onToast }: PlatformAccountsSectionProps) {
  const { t } = useConfig();
  const {
    accounts,
    providers,
    loading,
    loadFailure,
    reload,
    adding,
    verifyingIds,
    removingIds,
    addAccount,
    verifyAccount,
    removeAccount,
  } = usePlatformAccounts();
  const titleId = useId();
  const platformLabelId = useId();
  const platformSelectId = useId();
  const tokenHelpId = useId();

  const [selectedPlatform, setSelectedPlatform] = useState('');
  const [token, setToken] = useState('');
  const [addFailure, setAddFailure] = useState<{ error: unknown } | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<PlatformAccount | null>(null);
  // True while the OAuth login dialog runs: the login button waits for it,
  // so a second login cannot be started on top of a running one.
  const [oauthOpen, setOauthOpen] = useState(false);
  // The optional GitHub username the authorize page should ask for: the
  // way to add a second account while the browser is signed in as the
  // first. Empty sends no hint.
  const [oauthLogin, setOauthLogin] = useState('');

  // With a single platform there is nothing to choose, so no selector asks.
  const platform = providers.length === 1 ? providers[0] : selectedPlatform;
  const canAdd = platform !== '' && token.trim() !== '' && !adding;
  const removalBusy = pendingRemoval !== null && removingIds.has(pendingRemoval.id);
  // The accounts of the platform the sign-in adds — GitHub, the platform
  // of its two flows. While the login waits, the dialog turns them into
  // the guidance that tells the reader how to reach another account.
  const existingLogins = accounts
    .filter((item) => item.platform === 'github')
    .map((item) => item.login);

  const submit = async (): Promise<void> => {
    if (!canAdd) return;
    setAddFailure(null);
    const result = await addAccount(platform, token.trim());
    if (result.ok) {
      setToken('');
      onToast({
        message: t('platformAccountAdded').replace('{login}', () => result.value.login),
        type: 'success',
      });
      return;
    }
    setAddFailure({ error: result.error });
    if (tokenRejected(result.error)) setToken('');
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
  };

  // Enter submits this form alone: the settings page also listens for Enter
  // on the document and would otherwise save its own settings.
  const handleTokenKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      void submit();
    }
  };

  // Enter in the username field submits nothing: the form around it adds a
  // pasted token, and the settings page would otherwise save its own
  // settings. The value travels with the sign-in button, not on its own.
  const handleOauthLoginKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const verify = async (account: PlatformAccount): Promise<void> => {
    const result = await verifyAccount(account.id);
    if (result.ok) {
      onToast({
        message: t('platformAccountVerified').replace('{login}', () => result.value.login),
        type: 'success',
      });
    } else {
      onToast({ message: accountErrorText(t, result.error), type: 'error' });
    }
  };

  const confirmRemoval = async (): Promise<void> => {
    if (pendingRemoval === null) return;
    const { id, login } = pendingRemoval;
    const result = await removeAccount(id);
    setPendingRemoval(null);
    if (result.ok) {
      onToast({ message: t('platformAccountRemoved').replace('{login}', () => login), type: 'success' });
    } else {
      onToast({ message: accountErrorText(t, result.error), type: 'error' });
    }
  };

  // A finished OAuth login closes its dialog, refreshes the list and tells
  // the account the same way a pasted token does: the two ways to an
  // account end in the same words.
  const handleOAuthFinished = (account: PlatformAccount): void => {
    setOauthOpen(false);
    void reload();
    onToast({
      message: t('platformAccountAdded').replace('{login}', () => account.login),
      type: 'success',
    });
  };

  return (
    <Box component="section" aria-labelledby={titleId}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <Typography id={titleId} variant="subtitle2" sx={{ color: 'text.secondary' }}>
          {t('platformAccountSectionTitle')}
        </Typography>
        <Chip size="small" color="success" variant="outlined" label={t('saveMethodInstant')} />
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {t('platformAccountSectionDescription')}
      </Typography>

      {loading ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">
            {t('loading')}
          </Typography>
        </Box>
      ) : loadFailure !== null ? (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => void reload()}>
              {t('retry')}
            </Button>
          }
        >
          {t('platformAccountLoadFailed')} {accountErrorText(t, loadFailure.error)}
        </Alert>
      ) : (
        <>
          {accounts.length === 0 ? (
            <EmptyState
              compact
              title={t('platformAccountEmptyTitle')}
              description={t('platformAccountEmptyHint')}
            />
          ) : (
            <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 1 }}>
              {accounts.map((account) => (
                <AccountRow
                  key={account.id}
                  account={account}
                  verifying={verifyingIds.has(account.id)}
                  removing={removingIds.has(account.id)}
                  onVerify={(item) => void verify(item)}
                  onRemove={setPendingRemoval}
                />
              ))}
            </Box>
          )}

          {providers.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              {t('platformAccountNoProviders')}
            </Typography>
          ) : (
            <Box
              component="form"
              noValidate
              onSubmit={handleSubmit}
              aria-label={t('platformAccountAddAndVerify')}
              sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 2, maxWidth: 640 }}
            >
              <Box sx={{ display: 'flex', alignItems: 'flex-start', flexWrap: 'wrap', gap: 1.5 }}>
                {providers.length === 1 ? (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">
                      {t('platform')}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {platformDisplayName(providers[0])}
                    </Typography>
                  </Box>
                ) : (
                  <FormControl size="small" sx={{ minWidth: 160 }}>
                    <InputLabel id={platformLabelId}>{t('platform')}</InputLabel>
                    <Select
                      labelId={platformLabelId}
                      id={platformSelectId}
                      value={platform}
                      label={t('platform')}
                      disabled={adding}
                      onChange={(event) => setSelectedPlatform(event.target.value as string)}
                    >
                      {providers.map((item) => (
                        <MenuItem key={item} value={item}>
                          {platformDisplayName(item)}
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                )}
                <TextField
                  size="small"
                  type="password"
                  label={t('platformAccountTokenLabel')}
                  placeholder={t('platformAccountTokenPlaceholder')}
                  value={token}
                  // The field and the platform stay as they were until the request
                  // ended: a token typed meanwhile would be cleared with the sent one.
                  disabled={adding}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setAddFailure(null);
                  }}
                  onKeyDown={handleTokenKeyDown}
                  inputProps={{ autoComplete: 'off', 'aria-describedby': tokenHelpId }}
                  sx={{ flex: '1 1 15rem' }}
                />
                <Button
                  type="submit"
                  variant="contained"
                  size="small"
                  disabled={!canAdd}
                  aria-busy={adding}
                  startIcon={adding ? <CircularProgress size={18} color="inherit" /> : null}
                  sx={{ py: 1 }}
                >
                  {t('platformAccountAddAndVerify')}
                </Button>
                {/* The other way to an account, beside the pasted token:
                    GitHub's own sign-in, marked by GitHub's own mark. While
                    its dialog runs, the button waits, so a login is never
                    started on top of a running one. */}
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => setOauthOpen(true)}
                  disabled={oauthOpen}
                  startIcon={<GitHub />}
                  sx={{ py: 1 }}
                >
                  {t('platformAccountOAuthButton')}
                </Button>
                {/* The second-account way into that sign-in: the username
                    the authorize page should ask for, so a browser signed in
                    as one account can still add another. Optional — the field
                    can stay empty, and then GitHub decides who the page asks
                    for. */}
                <TextField
                  size="small"
                  label={t('platformAccountOAuthLoginLabel')}
                  value={oauthLogin}
                  disabled={oauthOpen}
                  onChange={(event) => setOauthLogin(event.target.value)}
                  onKeyDown={handleOauthLoginKeyDown}
                  helperText={t('platformAccountOAuthLoginHelp')}
                  inputProps={{ autoComplete: 'off' }}
                  sx={{ flex: '1 1 12rem' }}
                />
              </Box>
              <Typography id={tokenHelpId} variant="caption" color="text.secondary">
                {t('platformAccountTokenHelp')}
              </Typography>
              {/* The way to a token, right where one is asked for: the link opens
                  GitHub's creation page, the line under it names the steps. */}
              <TokenCreateLink />
              <Typography variant="caption" color="text.secondary">
                {t('platformAccountTokenSteps')}
              </Typography>
              {addFailure !== null && (
                <Alert severity="error">
                  {accountErrorText(t, addFailure.error)}
                  {permissionsRejected(addFailure.error) && <TokenCreateLink />}
                </Alert>
              )}
            </Box>
          )}
        </>
      )}

      <Dialog
        open={pendingRemoval !== null}
        onClose={() => setPendingRemoval(null)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>
          {t('platformAccountRemoveTitle').replace('{login}', () => pendingRemoval?.login ?? '')}
        </DialogTitle>
        <DialogContent>
          <Alert severity="warning">{t('platformAccountRemoveMessage')}</Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingRemoval(null)} disabled={removalBusy}>
            {t('cancel')}
          </Button>
          <Button
            color="error"
            variant="contained"
            disabled={removalBusy}
            onClick={() => void confirmRemoval()}
            aria-busy={removalBusy}
          >
            {t('platformAccountRemoveConfirm')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Mounted only while a login runs, so every login starts with a
          clean state of its own. Cancel stops the polls and leaves the
          session to the server's own expiry. The username field's value
          and the accounts already on the platform travel with it, so the
          login can hint at the account to ask for and tell the reader
          how to reach another one. */}
      {oauthOpen && (
        <OAuthLoginDialog
          onCancel={() => setOauthOpen(false)}
          onFinished={handleOAuthFinished}
          login={oauthLogin.trim()}
          existingLogins={existingLogins}
        />
      )}
    </Box>
  );
}
