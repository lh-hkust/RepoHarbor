import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRequestError, api } from '../api';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import type { PlatformAccount } from '../domain';
import { getTranslator, translations } from '../i18n';
import { OAuthLoginDialog } from '../components/OAuthLoginDialog';
import { renderWithTheme } from '../test-utils';
import { logger } from '../utils/logger';

/**
 * F-A2–F-A7: the OAuth login dialog against the OAuth endpoints of the api
 * module (task 04-tasks "AL-T3"). The dialog is rendered alone with the real
 * English translations; the timers are faked wherever the polls run, so a
 * test drives them itself.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      oauthStart: vi.fn(),
      oauthPoll: vi.fn(),
    },
  };
});

const start = () => vi.mocked(api.oauthStart);
const poll = () => vi.mocked(api.oauthPoll);

const en = translations.en;
const CANCEL = en.cancel;
const RETRY = en.retry;
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize?client_id=Ov23li&state=f61c6d1e8f7c4d22a1b3c5d7e9f0a2b4';
const DEVICE_PAGE = 'https://github.com/login/device';

/** The start answer of the browser flow, in the shape the API returns. */
const webStart = { session_id: 'web-session-1', authorize_url: AUTHORIZE_URL };

/** The start answer of the device flow, in the shape the API returns. */
const deviceStart = {
  session_id: 'device-session-1',
  user_code: 'WDJB-MJHT',
  verification_uri: DEVICE_PAGE,
  expires_in: 900,
  interval: 5,
};

/** A platform account in the shape the API returns. */
function account(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: 'The Octocat',
    avatar_url: 'https://avatars.githubusercontent.com/u/583231',
    profile_url: 'https://github.com/octocat',
    account_type: 'user',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_verified_at: '2026-01-02T03:04:05Z',
    lists: [],
    ...overrides,
  };
}

/**
 * Renders the dialog alone, with the real English translations. The
 * optional second-account props — the login hint and the accounts already
 * on the platform — default to the ones a login without them carries.
 */
function renderDialog(
  onCancel = vi.fn(),
  onFinished = vi.fn(),
  extra: { login?: string; existingLogins?: string[] } = {},
) {
  const value = { t: getTranslator('en') } as unknown as ConfigState;
  const view = renderWithTheme(
    <ConfigContext.Provider value={value}>
      <OAuthLoginDialog onCancel={onCancel} onFinished={onFinished} {...extra} />
    </ConfigContext.Provider>,
  );
  return { ...view, onCancel, onFinished };
}

/** Spies on the tab the dialog opens, so nothing is really opened and the call is seen. */
function spyWindowOpen() {
  return vi.spyOn(window, 'open').mockReturnValue(null);
}

/** Runs the pending microtasks and the timers the login scheduled. */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** Reads the source of a file next to this test's folders. */
function sourceOf(...segments: string[]): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, ...segments), 'utf-8');
}

/** Stands a clipboard in for the browser's, which jsdom does not offer. */
function stubClipboard(writeText: (text: string) => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

/**
 * Stands a `document.execCommand` in for the browser's, which jsdom does
 * not offer, answering `result` whatever it is asked to run.
 */
function stubExecCommand(result: boolean): ReturnType<typeof vi.fn> {
  const execCommand = vi.fn().mockReturnValue(result);
  Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
  return execCommand;
}

beforeEach(() => {
  // The dialog reports failed requests on the logger.
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  // Every test sets the answers it needs; one left behind by an earlier test must not leak in.
  start().mockReset();
  poll().mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  // A clipboard or an execCommand stood in by a test must not leak into the next one.
  delete (navigator as { clipboard?: unknown }).clipboard;
  delete (document as { execCommand?: unknown }).execCommand;
});

describe('the OAuth dialog source', () => {
  const dialogSource = sourceOf('..', 'components', 'OAuthLoginDialog.tsx');

  it('logs through the logger instead of the browser console', () => {
    // Assembled at runtime so this file does not contain the call it forbids.
    const browserConsoleCall = new RegExp(`\\bconsole\\s*\\.`);
    expect(dialogSource).not.toMatch(browserConsoleCall);
  });

  it('takes its copy only from the translator and only with keys that exist', () => {
    const keys = [...dialogSource.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(Object.prototype.hasOwnProperty.call(en, key), key).toBe(true);
    }
    // The copy comes from i18n.ts: nothing user-facing is written in the component.
    expect(dialogSource).not.toMatch(/>\s*[A-Za-z][A-Za-z ]{2,}\s*</);
  });

  it('never touches browser storage', () => {
    expect(dialogSource).not.toMatch(/localStorage|sessionStorage/);
  });
});

describe('F-A2: the browser flow', () => {
  it('starts the web flow, opens the authorization page and waits for it', async () => {
    vi.useFakeTimers();
    const open = spyWindowOpen();
    start().mockResolvedValue(webStart);
    renderDialog();

    // The start is on its way before any answer arrives.
    expect(screen.getByText(en.platformAccountOAuthStarting)).toBeInTheDocument();

    await advance(0);
    expect(start()).toHaveBeenCalledWith('web', undefined);
    expect(open).toHaveBeenCalledWith(AUTHORIZE_URL, '_blank', 'noopener,noreferrer');
    // The waiting dialog: the spinner runs, Cancel is there and the page is named.
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CANCEL })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.platformAccountOAuthAuthorizeAgain })).toHaveAttribute(
      'href',
      AUTHORIZE_URL,
    );
    // No poll before the interval passed.
    expect(poll()).not.toHaveBeenCalled();
  });

  it('shows the failure and offers a retry when the start itself fails', async () => {
    vi.useFakeTimers();
    const open = spyWindowOpen();
    start().mockRejectedValue(new ApiRequestError('RepoHarbor could not reach GitHub', undefined, 502));
    renderDialog();

    await advance(0);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
    expect(screen.getByText('RepoHarbor could not reach GitHub')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
    // Nothing was opened: the login never got a page to open.
    expect(open).not.toHaveBeenCalled();
  });

  it('shows the failure when the start answer names neither flow', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue({} as never);
    renderDialog();

    await advance(0);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
  });

  it('starts the login over when Retry is pressed', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'expired' });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthExpired)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    await advance(0);
    expect(start()).toHaveBeenCalledTimes(2);
    expect(start()).toHaveBeenLastCalledWith('web', undefined);
    // The whole login runs again, from its waiting state.
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();
  });
});

describe('F-A3: the polls of the browser flow', () => {
  it('polls the session every five seconds', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    expect(poll()).not.toHaveBeenCalled();

    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    expect(poll()).toHaveBeenCalledWith('web-session-1');
    // Still waiting: the pending answer changes nothing.
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();

    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(2);
  });

  it('follows the interval a pending poll answer suggests', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    // The first pending answer carries interval=2 — the server heeded a
    // slow_down and tells the client to wait two seconds, not five.
    poll()
      .mockResolvedValueOnce({ status: 'pending', interval: 2 })
      .mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    // The next poll runs at the interval the pending answer suggested,
    // not the fixed five seconds.
    await advance(2_000);
    expect(poll()).toHaveBeenCalledTimes(2);
    // A pending answer with no interval keeps the last interval the
    // session kept: two seconds, the one the first answer named.
    await advance(2_000);
    expect(poll()).toHaveBeenCalledTimes(3);
  });

  it('falls back to the last interval when a pending answer carries no interval', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    // No interval in any pending answer: the fixed five seconds holds.
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(2);
  });

  it('ignores an invalid interval and keeps the last interval', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll()
      .mockResolvedValueOnce({ status: 'pending', interval: 0 })
      .mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    // interval=0 is invalid: the fixed five seconds holds.
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(2);
  });

  it('reports the account a success answer added and stops the polls', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    const added = account({ id: 'account-2', login: 'hubot' });
    start().mockResolvedValue(webStart);
    poll()
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'success', account: added });
    const { onFinished } = renderDialog();

    await advance(5_000);
    expect(onFinished).not.toHaveBeenCalled();
    await advance(5_000);
    expect(onFinished).toHaveBeenCalledWith(added);

    // Nothing is polled past the finish.
    await advance(20_000);
    expect(poll()).toHaveBeenCalledTimes(2);
  });

  it('shows the failure when a success answer carries no account', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'success' });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
  });
});

describe('F-A4: the fallback to the device flow', () => {
  it('switches to the device flow and shows its code, its page and the waiting', async () => {
    vi.useFakeTimers();
    const open = spyWindowOpen();
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    expect(start()).toHaveBeenNthCalledWith(1, 'web', undefined);
    expect(start()).toHaveBeenNthCalledWith(2, 'device', undefined);
    // The code, large and copyable, and named with its label and itself —
    // a label alone would keep a reader from hearing the code.
    const code = screen.getByText(deviceStart.user_code);
    expect(code).toHaveAccessibleName(`${en.platformAccountOAuthDeviceCode} ${deviceStart.user_code}`);
    expect(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode })).toBeInTheDocument();
    // The device page: opened, offered as a button, and spelled out.
    expect(open).toHaveBeenCalledWith(DEVICE_PAGE, '_blank', 'noopener,noreferrer');
    expect(screen.getByRole('button', { name: en.platformAccountOAuthOpenDevicePage })).toBeInTheDocument();
    expect(screen.getByText(DEVICE_PAGE)).toBeInTheDocument();
    expect(screen.getByText(en.platformAccountOAuthDeviceHint)).toBeInTheDocument();
    expect(screen.getByText(en.platformAccountOAuthWaitingDevice)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: CANCEL })).toBeInTheDocument();
  });

  it('copies the code through the clipboard and says so', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode }));
    await advance(0);
    expect(writeText).toHaveBeenCalledWith(deviceStart.user_code);
    expect(screen.getByRole('button', { name: en.platformAccountOAuthCodeCopied })).toBeInTheDocument();
  });

  it('copies the code the old way when the browser offers no clipboard, and cleans up behind itself', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    // jsdom offers no clipboard at all, which is exactly the case: the
    // browser of an insecure context (the app opened through a LAN address).
    const execCommand = stubExecCommand(true);
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode }));
    await advance(0);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(screen.getByRole('button', { name: en.platformAccountOAuthCodeCopied })).toBeInTheDocument();
    // The helper textarea the old way needs is gone again.
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('falls back to the old way when the clipboard api refuses', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    const writeText = vi.fn().mockRejectedValue(new Error('Document is not focused'));
    stubClipboard(writeText);
    const execCommand = stubExecCommand(true);
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode }));
    await advance(0);
    expect(writeText).toHaveBeenCalledWith(deviceStart.user_code);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(screen.getByRole('button', { name: en.platformAccountOAuthCodeCopied })).toBeInTheDocument();
  });

  it('says the code could not be copied when every way failed', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    stubExecCommand(false);
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    // The button still says what it said…
    fireEvent.click(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode }));
    await advance(0);
    expect(screen.getByRole('button', { name: en.platformAccountOAuthCopyCode })).toBeInTheDocument();
    expect(screen.getByText(deviceStart.user_code)).toBeInTheDocument();
    // …and the copy is told apart: it did not work, by hand it will.
    expect(screen.getByText(en.platformAccountOAuthCopyFailed)).toBeInTheDocument();
  });
});

describe('F-A5: the polls of the device flow', () => {
  it('polls the session at the interval its start answered', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start()
      .mockResolvedValueOnce({ fallback_to_device: true })
      .mockResolvedValueOnce({ ...deviceStart, interval: 2 });
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    // Not before the interval the start answered has passed…
    await advance(1_999);
    expect(poll()).not.toHaveBeenCalled();
    // …then on its second.
    await advance(1);
    expect(poll()).toHaveBeenCalledTimes(1);
    expect(poll()).toHaveBeenCalledWith('device-session-1');

    await advance(2_000);
    expect(poll()).toHaveBeenCalledTimes(2);
    // Still waiting, as the pending answers say.
    expect(screen.getByText(en.platformAccountOAuthWaitingDevice)).toBeInTheDocument();
  });

  it('falls back to the fixed five seconds when the start answered no interval', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start()
      .mockResolvedValueOnce({ fallback_to_device: true })
      .mockResolvedValueOnce({ ...deviceStart, interval: 0 });
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    await advance(4_999);
    expect(poll()).not.toHaveBeenCalled();
    await advance(1);
    expect(poll()).toHaveBeenCalledTimes(1);
  });

  it('follows the interval a pending poll answer suggests in the device flow', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start()
      .mockResolvedValueOnce({ fallback_to_device: true })
      .mockResolvedValueOnce({ ...deviceStart, interval: 5 });
    // The first pending answer carries interval=3 — the server heeded a
    // slow_down and tells the client to wait three seconds, not five.
    poll()
      .mockResolvedValueOnce({ status: 'pending', interval: 3 })
      .mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    // The device start answered interval=5, so the first poll runs at 5s.
    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    // The pending answer suggested 3s, so the next poll runs at 3s, not 5s.
    await advance(3_000);
    expect(poll()).toHaveBeenCalledTimes(2);
    // A pending answer with no interval keeps the last interval: 3s.
    await advance(3_000);
    expect(poll()).toHaveBeenCalledTimes(3);
  });

  it('reports the account a device success answer added', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    const added = account({ id: 'account-3', login: 'mona' });
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'success', account: added });
    const { onFinished } = renderDialog();

    await advance(5_000);
    expect(onFinished).toHaveBeenCalledWith(added);
  });

  it('shows the failure when the device flow cannot even start', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockRejectedValueOnce(
      new ApiRequestError('RepoHarbor could not reach GitHub', undefined, 502),
    );
    renderDialog();

    await advance(0);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
    expect(screen.getByText('RepoHarbor could not reach GitHub')).toBeInTheDocument();
  });
});

describe('F-A6: the expired session', () => {
  it('says the login timed out and offers a retry', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'expired' });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthExpired)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
    // The waiting is over.
    expect(screen.queryByText(en.platformAccountOAuthWaitingWeb)).not.toBeInTheDocument();
  });
});

describe('the refused and the failed login', () => {
  it('says the authorization was refused and offers a retry', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'denied' });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthDenied)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
  });

  it('shows the server reason when the login itself failed', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'error', message: 'Login failed: GitHub is unavailable.' });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
    expect(screen.getByText('Login failed: GitHub is unavailable.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: RETRY })).toBeInTheDocument();
  });

  it('keeps polling while a poll fails and the session may still answer', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(1);
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();

    await advance(5_000);
    expect(poll()).toHaveBeenCalledTimes(2);
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();
  });

  it('shows the failure when the session is gone: a 404 poll', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockRejectedValue(new ApiRequestError('OAuth session web-session-1 not found', undefined, 404));
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
    // Nothing is left to poll.
    await advance(10_000);
    expect(poll()).toHaveBeenCalledTimes(1);
  });

  it('shows the failure and logs when a poll answer names an unknown status', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'mystery' as never });
    renderDialog();

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthFailed)).toBeInTheDocument();
    // The unknown status was named in the log, not left waiting in silence.
    expect(logger.warn).toHaveBeenCalledWith('oauth: the poll answer named an unknown status:', 'mystery');
    // Nothing is left to poll.
    await advance(10_000);
    expect(poll()).toHaveBeenCalledTimes(1);
  });
});

describe('F-A7: Cancel', () => {
  it('stops the polls the moment it is pressed and leaves the session to the server', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    const { onCancel } = renderDialog();

    await advance(0);
    fireEvent.click(screen.getByRole('button', { name: CANCEL }));
    expect(onCancel).toHaveBeenCalled();

    // The polls stop with the dialog: no call, not even after the interval.
    await advance(30_000);
    expect(poll()).not.toHaveBeenCalled();
    // The session was left alone: no endpoint but the polls speaks for it.
  });

  it('cancels through the dialog\'s backdrop too', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    const { onCancel } = renderDialog();

    await advance(0);
    fireEvent.click(document.querySelector('.MuiBackdrop-root') as HTMLElement);
    expect(onCancel).toHaveBeenCalled();
    await advance(30_000);
    expect(poll()).not.toHaveBeenCalled();
  });
});

/** The guidance copy of the waiting pages, with the placeholders filled. */
function switchHint(logins: string[]): string {
  return en.platformAccountOAuthSwitchHint
    .replace('{platform}', 'GitHub')
    .replace('{existing_login}', () => logins.join(', '));
}

describe('MA: the login hint of a second account', () => {
  it('sends the username the section passed with the start of the browser flow', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    renderDialog(vi.fn(), vi.fn(), { login: 'user-b' });

    await advance(0);
    expect(start()).toHaveBeenCalledWith('web', 'user-b');
    // The authorize page opened as it always does — the hint changes who
    // it asks for, not the waiting.
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();
  });

  it('sends the username with the device start the browser flow falls back to', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog(vi.fn(), vi.fn(), { login: 'user-b' });

    await advance(0);
    expect(start()).toHaveBeenNthCalledWith(1, 'web', 'user-b');
    expect(start()).toHaveBeenNthCalledWith(2, 'device', 'user-b');
  });

  it('sends no username when the field was blank, whichever blank it held', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    renderDialog(vi.fn(), vi.fn(), { login: '  ' });

    await advance(0);
    expect(start()).toHaveBeenCalledWith('web', undefined);
  });

  it('carries the hint into a retry, as the field stands then', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'expired' });
    renderDialog(vi.fn(), vi.fn(), { login: 'user-b' });

    await advance(5_000);
    expect(screen.getByText(en.platformAccountOAuthExpired)).toBeInTheDocument();

    // The retry runs the whole login again, with the hint once more.
    fireEvent.click(screen.getByRole('button', { name: RETRY }));
    await advance(0);
    expect(start()).toHaveBeenNthCalledWith(2, 'web', 'user-b');
  });
});

describe('MA: the multi-account guidance of the waiting pages', () => {
  it('tells how to reach another account while the web flow waits, naming the one already in', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog(vi.fn(), vi.fn(), { existingLogins: ['octocat'] });

    await advance(0);
    expect(screen.getByText(switchHint(['octocat']))).toBeInTheDocument();
  });

  it('names every account already in, when there are several', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog(vi.fn(), vi.fn(), { existingLogins: ['octocat', 'hubot'] });

    await advance(0);
    expect(screen.getByText(switchHint(['octocat', 'hubot']))).toBeInTheDocument();
  });

  it('shows the same guidance under the device code the user types', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValueOnce({ fallback_to_device: true }).mockResolvedValueOnce(deviceStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog(vi.fn(), vi.fn(), { existingLogins: ['octocat'] });

    await advance(0);
    expect(screen.getByText(deviceStart.user_code)).toBeInTheDocument();
    expect(screen.getByText(switchHint(['octocat']))).toBeInTheDocument();
  });

  it('shows no guidance while no account of the platform exists', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog(vi.fn(), vi.fn(), { existingLogins: [] });

    await advance(0);
    expect(screen.getByText(en.platformAccountOAuthWaitingWeb)).toBeInTheDocument();
    expect(screen.queryByText(switchHint(['octocat']))).not.toBeInTheDocument();
  });

  it('shows no guidance when the section told it nothing about the accounts', async () => {
    vi.useFakeTimers();
    spyWindowOpen();
    start().mockResolvedValue(webStart);
    poll().mockResolvedValue({ status: 'pending' });
    renderDialog();

    await advance(0);
    expect(screen.queryByText(en.platformAccountOAuthSwitchHint)).not.toBeInTheDocument();
  });
});
