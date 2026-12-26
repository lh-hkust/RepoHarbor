import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRequestError, api } from '../api';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import type { PlatformAccount, Settings } from '../domain';
import { getTranslator, translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { MockEventSource } from '../__mocks__/MockEventSource';
import {
  AVATAR_FALLBACK_COLORS,
  avatarFallbackColor,
  PlatformAccountsSection,
} from '../components/PlatformAccountsSection';
// The LAN owner panel mounts inside SettingsView and calls the LAN control
// plane on its own. These tests are about the platform accounts section, so
// the panel's endpoints answer safe defaults instead of a real fetch, which
// jsdom cannot resolve for a relative URL anyway.
vi.mock('../lan/lanApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lan/lanApi')>();
  return {
    ...actual,
    lanApi: {
      ...actual.lanApi,
      // Plain functions, not vi.fn with mockResolvedValue: the tests of
      // these files reset all mocks between cases, which would strip a
      // mock implementation and turn the answer into undefined.
      getStatus: async () => ({
        enabled: false,
        listening: false,
        bind_address: null,
        bind_all_interfaces: false,
        port: 8428,
        stopped_by: null,
        last_error: null,
        last_error_at: null,
        san: [],
        cert_fingerprint_sha256: null,
        sessions_count: 0,
        pending_count: 0,
      }),
      getInterfaces: async () => ({ interfaces: [] }),
      listPending: async () => ({ pending: [] }),
      listSessions: async () => ({ sessions: [] }),
    },
  };
});

import { SettingsView } from '../components/SettingsView';
import { renderWithProviders, renderWithTheme } from '../test-utils';
import { logger } from '../utils/logger';

/**
 * T3: the account section of the settings page against the account endpoints
 * of the api module (contract §4.2 and §4.3). The section is rendered alone
 * with the real English translations, and once inside the real `SettingsView`
 * for what depends on the page around it.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listAccountProviders: vi.fn(),
      listPlatformAccounts: vi.fn(),
      addPlatformAccount: vi.fn(),
      verifyPlatformAccount: vi.fn(),
      deletePlatformAccount: vi.fn(),
      oauthStart: vi.fn(),
      oauthPoll: vi.fn(),
    },
  };
});

const listProviders = () => vi.mocked(api.listAccountProviders);
const listAccounts = () => vi.mocked(api.listPlatformAccounts);
const add = () => vi.mocked(api.addPlatformAccount);
const verify = () => vi.mocked(api.verifyPlatformAccount);
const remove = () => vi.mocked(api.deletePlatformAccount);
const oauthStart = () => vi.mocked(api.oauthStart);
const oauthPoll = () => vi.mocked(api.oauthPoll);

const en = translations.en;
const TOKEN = 'ghp_a_private_token_for_the_tests';
const RATE_LIMITED_MESSAGE = 'API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)';

const ADD_BUTTON = en.platformAccountAddAndVerify;
const TOKEN_LABEL = en.platformAccountTokenLabel;
const REVERIFY_BUTTON = en.platformAccountReverify;
const REMOVE_BUTTON = en.platformAccountRemove;
const REMOVE_CONFIRM = en.platformAccountRemoveConfirm;
const OAUTH_BUTTON = en.platformAccountOAuthButton;
const OAUTH_WAITING_WEB = en.platformAccountOAuthWaitingWeb;
const OAUTH_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize?client_id=Ov23li&state=f61c6d1e8f7c4d22a1b3c5d7e9f0a2b4';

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

/** A request that stays open until the test settles it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** The English copy of a key, as the section's translator returns it. */
const text = (key: TranslationKey): string => en[key] ?? key;

/** Renders the section alone, with the real English translations. */
function renderSection(onToast = vi.fn()) {
  const value = { t: getTranslator('en') } as unknown as ConfigState;
  const view = renderWithTheme(
    <ConfigContext.Provider value={value}>
      <PlatformAccountsSection onToast={onToast} />
    </ConfigContext.Provider>,
  );
  return { ...view, onToast };
}

const tokenInput = (): HTMLInputElement => screen.getByLabelText(TOKEN_LABEL);
const addButton = (): HTMLButtonElement => screen.getByRole('button', { name: ADD_BUTTON });

/** Types a token into the empty form and waits for the list to be in place. */
async function fillToken(user: ReturnType<typeof userEvent.setup>, value = TOKEN): Promise<void> {
  await screen.findByLabelText(TOKEN_LABEL);
  await user.type(tokenInput(), value);
}

/** Reads the source of a file next to this test's folders. */
function sourceOf(...segments: string[]): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, ...segments), 'utf-8');
}

/** A storage that records every write made to it. */
function recordingStorage(globalName: string): Array<[string, string]> {
  const entries = new Map<string, string>();
  const writes: Array<[string, string]> = [];
  vi.stubGlobal(globalName, {
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      writes.push([key, String(value)]);
      entries.set(key, String(value));
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
    clear: () => entries.clear(),
  });
  return writes;
}

beforeEach(() => {
  // The hook behind the section reports failed requests on the logger.
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  // Every test sets the answers it needs; one left behind by an earlier test must not leak in.
  listProviders().mockReset();
  listAccounts().mockReset();
  add().mockReset();
  verify().mockReset();
  remove().mockReset();
  oauthStart().mockReset();
  oauthPoll().mockReset();
  listProviders().mockResolvedValue({ platforms: ['github'] });
  listAccounts().mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('T3-A1: where the account section lives', () => {
  const sectionSource = sourceOf('..', 'components', 'PlatformAccountsSection.tsx');
  const hookSource = sourceOf('..', 'hooks', 'usePlatformAccounts.ts');

  it('passes the source scan SettingsView passes: no hard-coded English JSX text or literal placeholder and help text', () => {
    // The same scan as SettingsView.test.tsx, on the new component.
    const englishWords = [
      'Debug', 'Info', 'Warn', 'Error',
      'Save', 'Cancel', 'Delete', 'Browse',
      'Create', 'Edit', 'Close', 'Confirm', 'Retry', 'Loading',
    ];
    const hardcoded: string[] = [];
    for (const word of englishWords) {
      if (new RegExp(`>${word}<`, 'g').test(sectionSource)) {
        hardcoded.push(`Hardcoded "${word}" in JSX text`);
      }
    }
    let match: RegExpExecArray | null;
    const doubleQuoted = /(?:placeholder|helpText)="([^"]*)"/g;
    while ((match = doubleQuoted.exec(sectionSource)) !== null) {
      hardcoded.push(`Hardcoded placeholder/helpText: "${match[1]}"`);
    }
    const singleQuoted = /(?:placeholder|helpText)='([^']*)'/g;
    while ((match = singleQuoted.exec(sectionSource)) !== null) {
      hardcoded.push(`Hardcoded placeholder/helpText (single-quoted): "${match[1]}"`);
    }
    expect(hardcoded).toEqual([]);
  });

  it('draws no card of its own, so the sync tab keeps its single card', () => {
    expect(sectionSource).not.toMatch(/\bCard\b/);
  });

  it('logs through the logger instead of the browser console', () => {
    // Assembled at runtime so this file does not contain the call it forbids.
    const browserConsoleCall = new RegExp(`\\bconsole\\s*\\.`);
    expect(sectionSource).not.toMatch(browserConsoleCall);
    expect(hookSource).not.toMatch(browserConsoleCall);
  });

  it('takes its copy only from the translator and only with keys that exist', () => {
    const keys = [...sectionSource.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(Object.prototype.hasOwnProperty.call(en, key), key).toBe(true);
    }
    // The copy comes from i18n.ts: nothing user-facing is written in the component.
    expect(sectionSource).not.toMatch(/>\s*[A-Za-z][A-Za-z ]{2,}\s*</);
  });

  it('never touches browser storage', () => {
    expect(sectionSource).not.toMatch(/localStorage|sessionStorage/);
    expect(hookSource).not.toMatch(/localStorage|sessionStorage/);
  });
});

describe('T3-A1 and T3-A9: the account section inside the settings page', () => {
  const settings = {
    default_proxy: null,
    cache_ttl_days: 7,
    db_path: null,
    pause_timeout_hours: 24,
    git_path: null,
    theme: 'dark',
    llm_api_key: '',
    llm_model: null,
    llm_endpoint: null,
    llm_api_format: null,
    language: 'en',
    font_size: 'base',
    log_retention_days: 30,
    log_retention_count: 1000,
    log_auto_cleanup_interval: 300,
    wizard_completed: 'true',
    scheduled_checksum_action: 'skip_mismatched',
    listen_port: 8427,
    auto_start: false,
    api_quota_threshold: 80,
    disk_space_threshold_gb: 1,
    default_landing_page: 'dashboard',
    mass_deletion_threshold_percent: 50,
  };
  const docks = [
    {
      id: 'dock1',
      name: 'Default',
      root_path: '/repos/default',
      naming_strategy: '{owner}/{repo}/{type}',
      scheduler_enabled: false,
      created_at: '',
      total_size: 0,
      default_proxy: null,
      default_sync_frequency: null,
    },
  ];

  function mockMatchMedia(): void {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })));
  }

  /** Renders the real settings page on its sync tab, where the `'api'` methods it reads answer at once. */
  function renderSyncTab(onToast = vi.fn()) {
    vi.spyOn(api, 'getSettings').mockResolvedValue(settings as unknown as Settings);
    vi.spyOn(api, 'getPlatforms').mockResolvedValue([
      { platform: 'github', enabled: true },
      { platform: 'gitee', enabled: false },
    ] as never);
    vi.spyOn(api, 'getPlatformQuota').mockResolvedValue({ remaining: null, limit: null, reset_at: null, reset_in_secs: null });
    vi.spyOn(api, 'getPlatformToken').mockResolvedValue({ configured: false });
    vi.spyOn(api, 'gitCheck').mockResolvedValue({ available: true, version: '2.43.0' });
    return renderWithProviders(
      <MemoryRouter initialEntries={['/settings/sync']}>
        <Routes>
          <Route path="/settings/:tab" element={<SettingsView onToast={onToast} />} />
        </Routes>
      </MemoryRouter>,
      {
        config: {
          docks: docks as never,
          settings: settings as unknown as Settings,
          schedulerStatus: { enabled: false, check_interval_secs: 300, items_with_schedule: 0, docks: [] as never },
        },
      },
    );
  }

  beforeEach(() => {
    mockMatchMedia();
    vi.stubGlobal('EventSource', MockEventSource);
  });

  it('shows the accounts after the platform tokens and before the GitLab section, inside the tab\'s one card', async () => {
    renderSyncTab();
    const accountsTitle = await screen.findByText('platformAccountSectionTitle');

    const tokenLabels = screen.getAllByText('platformToken');
    expect(tokenLabels.length).toBeGreaterThan(0);
    const lastTokenLabel = tokenLabels[tokenLabels.length - 1];
    expect(lastTokenLabel.compareDocumentPosition(accountsTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const gitlabTitle = screen.getByText('selfHostedGitlabConfig');
    expect(accountsTitle.compareDocumentPosition(gitlabTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const tabPanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    expect(tabPanel).not.toBeNull();
    const cards = tabPanel!.querySelectorAll('.MuiCard-root');
    expect(cards).toHaveLength(1);
    const section = accountsTitle.closest('section');
    expect(section).not.toBeNull();
    expect(cards[0].contains(section)).toBe(true);
    // The section itself adds no card, so the count stays at one with it in place.
    expect(section!.querySelectorAll('.MuiCard-root')).toHaveLength(0);
    expect(within(section!).getByText('saveMethodInstant')).toBeInTheDocument();
  });

  it('saves an account at once, without dirtying the settings or calling their save', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    renderSyncTab(onToast);
    const updateSettings = vi.spyOn(api, 'updateSettings');
    add().mockResolvedValue(account());

    const input = await screen.findByLabelText('platformAccountTokenLabel');
    await user.type(input, TOKEN);
    await user.click(screen.getByRole('button', { name: 'platformAccountAddAndVerify' }));

    await waitFor(() => expect(add()).toHaveBeenCalledWith('github', TOKEN));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith({ message: 'platformAccountAdded', type: 'success' }));
    // Everything the account section writes went to the account endpoint, none to the settings.
    expect(updateSettings).not.toHaveBeenCalled();
    // So the page sees nothing unsaved: no dirty mark and no "save everything" bar.
    expect(screen.queryAllByText('●')).toHaveLength(0);
    expect(screen.queryByText('saveAll')).not.toBeInTheDocument();
    // The account is listed.
    expect(screen.getByRole('link', { name: 'The Octocat' })).toHaveAttribute('href', account().profile_url);
  });

  it('lets Enter in the token field add the account instead of saving the settings of the page', async () => {
    renderSyncTab();
    const updateSettings = vi.spyOn(api, 'updateSettings');
    add().mockResolvedValue(account());

    const input = await screen.findByLabelText('platformAccountTokenLabel');
    fireEvent.change(input, { target: { value: TOKEN } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => expect(add()).toHaveBeenCalledTimes(1));
    expect(add()).toHaveBeenCalledWith('github', TOKEN);
    expect(updateSettings).not.toHaveBeenCalled();
  });
});

describe('T3-A2: no accounts yet', () => {
  it('shows the empty state together with the way to add an account', async () => {
    renderSection();

    expect(await screen.findByText(en.platformAccountEmptyTitle)).toBeInTheDocument();
    expect(screen.getByText(en.platformAccountEmptyHint)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: ADD_BUTTON })).toBeInTheDocument();
    expect(addButton()).toBeInTheDocument();
    expect(addButton()).toBeDisabled();
  });
});

describe('T3-A3: the add form', () => {
  it('takes the platforms of its selector from the account providers, and adds for the chosen one', async () => {
    const user = userEvent.setup();
    listProviders().mockResolvedValue({ platforms: ['github', 'gitee'] });
    add().mockResolvedValue(account({ id: 'account-2', platform: 'gitee', login: 'hubot' }));
    renderSection();

    await fillToken(user);
    const selector = screen.getByRole('combobox', { name: en.platform });
    await user.click(selector);
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(['GitHub', 'Gitee']);

    await user.click(screen.getByRole('option', { name: 'Gitee' }));
    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledWith('gitee', TOKEN));
  });

  it('shows no selector when a single platform is available, and adds for that platform', async () => {
    const user = userEvent.setup();
    listProviders().mockResolvedValue({ platforms: ['github'] });
    add().mockResolvedValue(account());
    renderSection();

    await fillToken(user);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('GitHub')).toBeInTheDocument();
    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledWith('github', TOKEN));
  });

  it('offers no form while no platform supports accounts', async () => {
    listProviders().mockResolvedValue({ platforms: [] });
    renderSection();

    expect(await screen.findByText(en.platformAccountNoProviders)).toBeInTheDocument();
    expect(screen.queryByLabelText(TOKEN_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ADD_BUTTON })).not.toBeInTheDocument();
  });

  it('hides the token, switches autocompletion off and names the permissions the token needs', async () => {
    renderSection();
    const input = (await screen.findByLabelText(TOKEN_LABEL)) as HTMLInputElement;

    expect(input.type).toBe('password');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(input).toHaveAttribute('placeholder', en.platformAccountTokenPlaceholder);
    // The help text is the field's description and says what the token needs at the very least.
    const help = document.getElementById(input.getAttribute('aria-describedby') ?? '');
    expect(help).not.toBeNull();
    expect(help!.textContent).toBe(en.platformAccountTokenHelp);
    expect(help!.textContent).toMatch(/at least/i);
    expect(help!.textContent).toMatch(/Starring/);
    expect(help!.textContent).toMatch(/Watching/);
  });

  it('keeps the add button disabled until a token is entered', async () => {
    const user = userEvent.setup();
    renderSection();
    await fillToken(user, '   ');

    expect(addButton()).toBeDisabled();
    await user.type(tokenInput(), 'x');
    expect(addButton()).toBeEnabled();
  });
});

describe('T3-A4: adding an account', () => {
  it('sends the token, disables the button meanwhile, clears the field and lists the account', async () => {
    const user = userEvent.setup();
    const pending = deferred<PlatformAccount>();
    add().mockReturnValue(pending.promise);
    const { container, onToast } = renderSection();
    await fillToken(user);

    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledTimes(1));
    expect(add()).toHaveBeenCalledWith('github', TOKEN);
    // While the request runs the button cannot start a second one, and still says what it does.
    expect(addButton()).toBeDisabled();
    expect(addButton()).toHaveAttribute('aria-busy', 'true');
    expect(addButton()).toHaveAccessibleName(ADD_BUTTON);
    expect(onToast).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(account());
    });

    await waitFor(() => expect(tokenInput().value).toBe(''));
    expect(addButton()).toHaveAttribute('aria-busy', 'false');
    // The field is empty again, so there is nothing left to submit.
    expect(addButton()).toBeDisabled();
    // The list shows the avatar, the login and the link to the profile.
    const link = screen.getByRole('link', { name: 'The Octocat' });
    expect(link).toHaveAttribute('href', account().profile_url);
    const row = link.closest('li');
    expect(row).not.toBeNull();
    expect(within(row!).getByText('octocat')).toBeInTheDocument();
    expect(within(row!).getByText('GitHub')).toBeInTheDocument();
    const image = container.querySelector('img');
    expect(image).not.toBeNull();
    // The picture loads through the server-side proxy, not the platform's
    // image host: the browser only ever talks to RepoHarbor.
    expect(image!.getAttribute('src')).toBe('/api/platform-accounts/account-1/avatar');
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith({ message: 'Account octocat added', type: 'success' });
  });

  it('sends the token trimmed of the spaces around it', async () => {
    const user = userEvent.setup();
    add().mockResolvedValue(account());
    renderSection();
    await fillToken(user, `  ${TOKEN}  `);

    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledWith('github', TOKEN));
  });

  it('adds the account when Enter is pressed in the token field', async () => {
    const user = userEvent.setup();
    add().mockResolvedValue(account());
    renderSection();
    await fillToken(user);

    await user.keyboard('{Enter}');

    await waitFor(() => expect(add()).toHaveBeenCalledWith('github', TOKEN));
  });

  it('keeps the token field and the platform selector locked while the request runs', async () => {
    const user = userEvent.setup();
    listProviders().mockResolvedValue({ platforms: ['github', 'gitee'] });
    const pending = deferred<PlatformAccount>();
    add().mockReturnValue(pending.promise);
    renderSection();
    await fillToken(user);
    const selector = screen.getByRole('combobox', { name: en.platform });
    expect(tokenInput()).toBeEnabled();
    expect(selector).not.toHaveAttribute('aria-disabled');
    await user.click(selector);
    await user.click(await screen.findByRole('option', { name: 'GitHub' }));

    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledTimes(1));
    // Nothing can be typed or picked while the token is on its way, so there is
    // no second token in the field when the request clears it.
    expect(tokenInput()).toBeDisabled();
    expect(selector).toHaveAttribute('aria-disabled', 'true');

    await act(async () => {
      pending.resolve(account());
    });

    await waitFor(() => expect(tokenInput()).toBeEnabled());
    expect(tokenInput().value).toBe('');
    expect(selector).not.toHaveAttribute('aria-disabled');
    expect(add()).toHaveBeenCalledWith('github', TOKEN);
  });
});

describe('T3-A5: a failed add', () => {
  const upstreamCopy = en.errorCodeAccountUpstream;
  const failures: Array<{ name: string; error: unknown; copy: string; keepsToken: boolean; link?: boolean }> = [
    {
      name: 'the platform rejected the token',
      error: new ApiRequestError('The platform rejected the access token', 'auth', 401, 'account_invalid_token'),
      copy: en.errorCodeAccountInvalidToken,
      keepsToken: false,
    },
    {
      name: 'the token lacks the read permissions',
      error: new ApiRequestError('The access token is missing required permissions', 'auth', 403, 'account_insufficient_permissions'),
      copy: en.errorCodeAccountPermissions,
      keepsToken: false,
      // Only this failure carries the link to the token creation page.
      link: true,
    },
    {
      name: 'RepoHarbor cannot reach the platform',
      error: new ApiRequestError('Could not reach the platform', 'network', 502, 'account_upstream_unavailable'),
      copy: upstreamCopy,
      keepsToken: true,
    },
    {
      name: 'the platform did not answer in time',
      error: new ApiRequestError('The platform did not respond in time', 'timeout', 504, 'account_timeout'),
      copy: upstreamCopy,
      keepsToken: true,
    },
    {
      name: 'the platform answered unexpectedly',
      error: new ApiRequestError('Unexpected response from the platform (HTTP 599)', 'server', 502, 'account_unexpected_response'),
      copy: upstreamCopy,
      keepsToken: true,
    },
    {
      name: 'the browser cannot reach RepoHarbor',
      error: new TypeError('Failed to fetch'),
      copy: en.errorCodeAccountNoServer,
      keepsToken: true,
    },
    {
      name: 'the platform rate limits the account',
      error: new ApiRequestError(RATE_LIMITED_MESSAGE, 'rate_limit', 429, 'account_rate_limited'),
      copy: en.errorCodeAccountRateLimit.replace('{seconds}', '45'),
      keepsToken: true,
    },
  ];

  it.each(failures)('shows its own copy when $name', async ({ error, copy, keepsToken, link }) => {
    const user = userEvent.setup();
    add().mockRejectedValue(error);
    const { onToast } = renderSection();
    await fillToken(user);

    await user.click(addButton());

    const alert = await screen.findByRole('alert');
    // The permission failure ends with the link to a new token; every other
    // failure stays the plain copy.
    expect(alert.textContent).toBe(link ? copy + en.platformAccountTokenCreateLink : copy);
    expect(alert.textContent).not.toContain('{seconds}');
    // An unusable token is forgotten; any other token stays for another attempt.
    expect(tokenInput().value).toBe(keepsToken ? TOKEN : '');
    // With the token still there, the next attempt is one click away.
    if (keepsToken) expect(addButton()).toBeEnabled();
    else expect(addButton()).toBeDisabled();
    expect(tokenInput()).toBeEnabled();
    expect(onToast).not.toHaveBeenCalled();
  });

  it('names both read permissions when the token lacks them, and carries the link to a new token', async () => {
    const user = userEvent.setup();
    add().mockRejectedValue(
      new ApiRequestError('The access token is missing required permissions', 'auth', 403, 'account_insufficient_permissions'),
    );
    renderSection();
    await fillToken(user);

    await user.click(addButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Starring/);
    expect(alert.textContent).toMatch(/Watching/);
    const link = within(alert).getByRole('link', { name: en.platformAccountTokenCreateLink });
    expect(link).toHaveAttribute('href', 'https://github.com/settings/personal-access-tokens/new');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('tells the two "cannot connect" cases apart', async () => {
    const user = userEvent.setup();
    add().mockRejectedValue(new TypeError('Failed to fetch'));
    renderSection();
    await fillToken(user);

    await user.click(addButton());

    const alert = await screen.findByRole('alert');
    // The browser lost RepoHarbor; the copy of the other case, RepoHarbor losing the platform, is not shown.
    expect(alert.textContent).toBe(en.errorCodeAccountNoServer);
    expect(alert.textContent).not.toBe(upstreamCopy);
  });

  it('fills the wait into a copy handed over by the generic mapping as well', async () => {
    const user = userEvent.setup();
    // RepoHarbor's own request limiter answers with plain text and no category, so no account key applies.
    add().mockRejectedValue(new ApiRequestError('Too many requests, retry after 120 seconds', undefined, 429));
    renderSection();
    await fillToken(user);

    await user.click(addButton());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(en.errorCategoryRateLimitRetry.replace('{seconds}', '120'));
    expect(tokenInput().value).toBe(TOKEN);
  });

  it('forgets the failure when the token is edited', async () => {
    const user = userEvent.setup();
    add().mockRejectedValue(new ApiRequestError('The platform rejected the access token', 'auth', 401, 'account_invalid_token'));
    renderSection();
    await fillToken(user);
    await user.click(addButton());
    await screen.findByRole('alert');

    await user.type(tokenInput(), 'x');

    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});

describe('T3-A6: verifying an account again', () => {
  const verifiedCopy = (value: string): string => text('platformAccountVerifiedAt').replace('{time}', () => new Date(value).toLocaleString());

  it('shows when the account was last verified', async () => {
    listAccounts().mockResolvedValue([account({ last_verified_at: null })]);
    renderSection();

    expect(await screen.findByText(en.platformAccountNeverVerified)).toBeInTheDocument();
  });

  it('shows the time the account was last verified at', async () => {
    listAccounts().mockResolvedValue([account()]);
    renderSection();
    expect(await screen.findByText(verifiedCopy(account().last_verified_at!))).toBeInTheDocument();
    // The login is listed besides the display name the account shows.
    expect(screen.getByText('octocat')).toBeInTheDocument();
  });

  it('verifies the account and shows what the answer says', async () => {
    const user = userEvent.setup();
    const pending = deferred<PlatformAccount>();
    verify().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([account()]);
    const { onToast } = renderSection();
    await screen.findByText(verifiedCopy(account().last_verified_at!));

    const reverify = screen.getByRole('button', { name: REVERIFY_BUTTON });
    await user.click(reverify);

    await waitFor(() => expect(verify()).toHaveBeenCalledTimes(1));
    expect(verify()).toHaveBeenCalledWith('account-1');
    expect(reverify).toBeDisabled();
    expect(reverify).toHaveAttribute('aria-busy', 'true');
    // Nothing changed before the server answered.
    expect(screen.getByText(verifiedCopy(account().last_verified_at!))).toBeInTheDocument();

    await act(async () => {
      pending.resolve(account({
        login: 'octocat',
        display_name: 'Octocat Renamed',
        avatar_url: 'https://avatars.githubusercontent.com/u/583231?v=4',
        last_verified_at: '2026-06-07T08:09:10Z',
      }));
    });

    expect(screen.getByRole('link', { name: 'Octocat Renamed' })).toBeInTheDocument();
    expect(screen.getByText(verifiedCopy('2026-06-07T08:09:10Z'))).toBeInTheDocument();
    expect(screen.queryByText(verifiedCopy(account().last_verified_at!))).not.toBeInTheDocument();
    expect(reverify).toBeEnabled();
    expect(onToast).toHaveBeenCalledWith({ message: 'Account octocat verified', type: 'success' });
  });

  it('reports a failed verification through the shared copy and keeps the account as it was', async () => {
    const user = userEvent.setup();
    verify().mockRejectedValue(new ApiRequestError('Could not reach the platform', 'network', 502, 'account_upstream_unavailable'));
    listAccounts().mockResolvedValue([account()]);
    const { onToast } = renderSection();
    await screen.findByText(verifiedCopy(account().last_verified_at!));

    await user.click(screen.getByRole('button', { name: REVERIFY_BUTTON }));

    await waitFor(() => expect(onToast).toHaveBeenCalledWith({ message: en.errorCodeAccountUpstream, type: 'error' }));
    expect(screen.getByText(verifiedCopy(account().last_verified_at!))).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'The Octocat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: REVERIFY_BUTTON })).toBeEnabled();
  });
});

describe('the two requests of an account exclude each other', () => {
  /** The listed row of the account with the given login. */
  function rowOf(container: HTMLElement, login: string): HTMLElement {
    const row = Array.from(container.querySelectorAll('li')).find((item) => item.textContent?.includes(login));
    expect(row, `no row for ${login}`).toBeDefined();
    return row as HTMLElement;
  }

  /** Whether each button of a row is disabled, by the copy on it. */
  function lockedButtons(row: HTMLElement): Record<string, boolean | undefined> {
    return Object.fromEntries(
      Array.from(row.querySelectorAll('button')).map((button) => [button.textContent, (button as HTMLButtonElement).disabled]),
    );
  }

  it('locks removing the account while it is being verified, and leaves other accounts alone', async () => {
    const user = userEvent.setup();
    const pending = deferred<PlatformAccount>();
    verify().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([
      account(),
      account({ id: 'account-2', login: 'hubot', display_name: null, avatar_url: null, profile_url: null }),
    ]);
    const { container } = renderSection();
    await screen.findByText('hubot');
    const row = rowOf(container, 'octocat');
    const otherRow = rowOf(container, 'hubot');
    expect(lockedButtons(row)).toEqual({ [REVERIFY_BUTTON]: false, [REMOVE_BUTTON]: false });

    await user.click(within(row).getByRole('button', { name: REVERIFY_BUTTON }));

    // The account cannot be removed while its verification runs: their answers could otherwise overtake each other.
    expect(lockedButtons(row)).toEqual({ [REVERIFY_BUTTON]: true, [REMOVE_BUTTON]: true });
    expect(lockedButtons(otherRow)).toEqual({ [REVERIFY_BUTTON]: false, [REMOVE_BUTTON]: false });

    await act(async () => {
      pending.resolve(account());
    });

    await waitFor(() => expect(lockedButtons(row)).toEqual({ [REVERIFY_BUTTON]: false, [REMOVE_BUTTON]: false }));
  });

  it('locks verifying the account while its removal runs', async () => {
    const user = userEvent.setup();
    const pending = deferred<{ status: string }>();
    remove().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([account()]);
    const { container } = renderSection();
    await screen.findByRole('link', { name: 'The Octocat' });
    const row = rowOf(container, 'octocat');

    await user.click(within(row).getByRole('button', { name: REMOVE_BUTTON }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: REMOVE_CONFIRM }));

    await waitFor(() => expect(remove()).toHaveBeenCalledTimes(1));
    expect(lockedButtons(row)).toEqual({ [REVERIFY_BUTTON]: true, [REMOVE_BUTTON]: true });

    await act(async () => {
      pending.resolve({ status: 'ok' });
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(container.querySelector(`li`)).toBeNull();
  });
});

describe('T3-A7: removing an account', () => {
  async function openRemovalDialog(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    // The first account's button: the one for `account()`.
    const first = (await screen.findAllByRole('button', { name: REMOVE_BUTTON }))[0];
    await user.click(first);
    return screen.findByRole('dialog');
  }

  it('asks first, saying what is deleted and what is kept, and sends nothing when cancelled', async () => {
    const user = userEvent.setup();
    listAccounts().mockResolvedValue([account()]);
    renderSection();

    const dialog = await openRemovalDialog(user);

    expect(within(dialog).getByText(en.platformAccountRemoveTitle.replace('{login}', 'octocat'))).toBeInTheDocument();
    const message = within(dialog).getByText(en.platformAccountRemoveMessage);
    // The confirmation names the token and the lists that go, and the repositories that stay.
    expect(message.textContent).toMatch(/access token/);
    expect(message.textContent).toMatch(/starred and watched/);
    expect(message.textContent).toMatch(/added to a dock are kept/);

    await user.click(within(dialog).getByRole('button', { name: en.cancel }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(remove()).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'The Octocat' })).toBeInTheDocument();
  });

  it('closes the confirmation without a request when it is dismissed', async () => {
    const user = userEvent.setup();
    listAccounts().mockResolvedValue([account()]);
    renderSection();

    const dialog = await openRemovalDialog(user);
    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(remove()).not.toHaveBeenCalled();
  });

  it('removes the account when confirmed, then lists it no more and says so', async () => {
    const user = userEvent.setup();
    const pending = deferred<{ status: string }>();
    remove().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([account(), account({ id: 'account-2', login: 'hubot', display_name: null, avatar_url: null, profile_url: null })]);
    const { container, onToast } = renderSection();
    const dialog = await openRemovalDialog(user);

    await user.click(within(dialog).getByRole('button', { name: REMOVE_CONFIRM }));

    await waitFor(() => expect(remove()).toHaveBeenCalledTimes(1));
    expect(remove()).toHaveBeenCalledWith('account-1');
    // The request cannot be sent twice, and the account is still listed.
    expect(within(dialog).getByRole('button', { name: REMOVE_CONFIRM })).toBeDisabled();
    // The open dialog hides the page behind it from assistive technology, so the row is read from the DOM.
    expect(container.querySelector(`a[href="${account().profile_url}"]`)).not.toBeNull();

    await act(async () => {
      pending.resolve({ status: 'ok' });
    });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(container.querySelector(`a[href="${account().profile_url}"]`)).toBeNull();
    expect(screen.getByText('hubot')).toBeInTheDocument();
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith({ message: 'Account octocat removed', type: 'success' });
  });

  it('keeps the account and reports why when the removal fails', async () => {
    const user = userEvent.setup();
    remove().mockRejectedValue(new ApiRequestError('Account not found', 'not_found', 404));
    listAccounts().mockResolvedValue([account()]);
    const { onToast } = renderSection();
    const dialog = await openRemovalDialog(user);

    await user.click(within(dialog).getByRole('button', { name: REMOVE_CONFIRM }));

    await waitFor(() => expect(onToast).toHaveBeenCalledWith({ message: en.errorCategoryNotFound, type: 'error' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('link', { name: 'The Octocat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: REMOVE_BUTTON })).toBeEnabled();
  });
});

describe('T3-A8: the token stays out of browser storage', () => {
  it('writes no token to localStorage or sessionStorage while one is added', async () => {
    const user = userEvent.setup();
    const localWrites = recordingStorage('localStorage');
    const sessionWrites = recordingStorage('sessionStorage');
    add().mockResolvedValue(account());
    renderSection();
    await fillToken(user);
    await user.click(addButton());

    await waitFor(() => expect(add()).toHaveBeenCalledWith('github', TOKEN));
    await waitFor(() => expect(tokenInput().value).toBe(''));

    // Both stores are inspected through every write made to them.
    for (const writes of [localWrites, sessionWrites]) {
      expect(JSON.stringify(writes)).not.toContain(TOKEN);
      // The section stores nothing at all: its accounts are the server's.
      expect(writes).toEqual([]);
    }
  });
});

describe('T3-A10: the avatar', () => {
  it('loads the picture through the server-side proxy, without a referrer and only when needed', async () => {
    listAccounts().mockResolvedValue([account()]);
    const { container } = renderSection();
    await screen.findByRole('link', { name: 'The Octocat' });

    const image = container.querySelector('img');
    expect(image).not.toBeNull();
    expect(image!.getAttribute('src')).toBe('/api/platform-accounts/account-1/avatar');
    expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(image).toHaveAttribute('loading', 'lazy');
  });

  it('falls back to the initial of the login when the picture fails to load, and shows no broken image', async () => {
    listAccounts().mockResolvedValue([account()]);
    const { container } = renderSection();
    await screen.findByRole('link', { name: 'The Octocat' });
    const image = container.querySelector('img');

    fireEvent.error(image!);

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.MuiAvatar-root')!.textContent).toBe('O');
    expect(screen.getByRole('link', { name: 'The Octocat' })).toBeInTheDocument();
  });

  it('shows the initial of the login when the account has no picture', async () => {
    listAccounts().mockResolvedValue([account({ avatar_url: null, login: 'hubot', display_name: null })]);
    const { container } = renderSection();
    await screen.findByText('hubot');

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.MuiAvatar-root')!.textContent).toBe('H');
  });

  it('shows no link when the account has no profile page', async () => {
    listAccounts().mockResolvedValue([account({ profile_url: null })]);
    const { container } = renderSection();

    expect(await screen.findByText('The Octocat')).toBeInTheDocument();
    // The row of the account holds no link; the only link of the section is
    // the token creation link of the form below it.
    const row = container.querySelector('li');
    expect(row).not.toBeNull();
    expect(within(row!).queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('the fallback initial and its color (U-A5)', () => {
  /** The HSL triplet of a palette color, as numbers. */
  function hslOf(color: string): [number, number, number] {
    const match = color.match(/^hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)$/);
    expect(match, color).not.toBeNull();
    return [Number(match![1]), Number(match![2]), Number(match![3])];
  }

  /**
   * The WCAG relative luminance of a palette color: its HSL triplet
   * converted to sRGB channels and folded into the WCAG formula.
   */
  function luminanceOf(color: string): number {
    const [hue, saturation, lightness] = hslOf(color);
    const c = (saturation / 100) * (1 - Math.abs((2 * lightness) / 100 - 1));
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lightness / 100 - c / 2;
    const [r, g, b] =
      hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
      : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
    const channel = (value: number): number => {
      const srgb = value + m;
      return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  }

  it('keeps every palette color at wcag aa contrast with the white initial', () => {
    for (const color of AVATAR_FALLBACK_COLORS) {
      // White is the letter the fallback draws, so the palette is judged
      // against white: 4.5:1 is the AA bar the review held it to.
      const contrast = 1.05 / (luminanceOf(color) + 0.05);
      expect(contrast, color).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('spreads twelve hues evenly, each at the saturation and lightness the repo pins for white text', () => {
    expect(AVATAR_FALLBACK_COLORS).toHaveLength(12);
    // The repo's standard for white text on a colored chip: HSL with
    // S ≥ 40% and L ≤ 45% (the sidebar navigation rule).
    AVATAR_FALLBACK_COLORS.forEach((color, index) => {
      const [hue, saturation, lightness] = hslOf(color);
      expect(hue, color).toBe(index * 30);
      expect(saturation, color).toBeGreaterThanOrEqual(40);
      expect(lightness, color).toBeLessThanOrEqual(45);
    });
  });

  it('colors the initial circle of a login with one of the palette colors, by the login itself', async () => {
    listAccounts().mockResolvedValue([
      account({ id: 'a-1', avatar_url: null, login: 'hubot', display_name: null }),
      account({ id: 'a-2', avatar_url: null, login: 'hubot', display_name: null }),
    ]);
    const { container } = renderSection();
    await screen.findAllByText('hubot');

    const avatars = container.querySelectorAll('.MuiAvatar-root');
    expect(avatars).toHaveLength(2);
    // Both circles of the same login wear the same color, and that color is
    // one of the palette, not the single color every account used to share.
    for (const avatar of avatars) {
      expect(avatar).toHaveStyle({ backgroundColor: avatarFallbackColor('hubot') });
      expect(AVATAR_FALLBACK_COLORS).toContain(avatarFallbackColor('hubot'));
    }
  });

  it('colors the failed fallback the same way as the missing one', async () => {
    listAccounts().mockResolvedValue([
      account({ id: 'a-1', avatar_url: null, login: 'hubot', display_name: null }),
      account({ id: 'a-2', avatar_url: 'https://avatars.example/failing', login: 'hubot', display_name: null }),
    ]);
    const { container } = renderSection();
    await screen.findAllByText('hubot');
    const failing = container.querySelector('img');

    fireEvent.error(failing!);

    const avatars = container.querySelectorAll('.MuiAvatar-root');
    expect(avatars).toHaveLength(2);
    expect(avatars[0]).toHaveStyle({ backgroundColor: avatarFallbackColor('hubot') });
    expect(avatars[1]).toHaveStyle({ backgroundColor: avatarFallbackColor('hubot') });
  });

  it('keeps different logins apart by color, not by the one color of before', () => {
    // Two logins whose hashes pick different colors: the palette holds
    // enough colors that a small set of logins spreads over it.
    const logins = ['octocat', 'hubot', 'torvalds', 'gaearon', 'sindresorhus', 'tj'];
    const colors = new Set(logins.map(avatarFallbackColor));
    expect(colors.size).toBeGreaterThan(1);
    for (const login of logins) {
      expect(AVATAR_FALLBACK_COLORS).toContain(avatarFallbackColor(login));
    }
  });
});

describe('loading the accounts', () => {
  it('says the accounts could not be loaded through the shared copy, and retries', async () => {
    const user = userEvent.setup();
    listAccounts().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderSection();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent?.startsWith(`${en.platformAccountLoadFailed} ${en.errorCodeAccountNoServer}`)).toBe(true);
    expect(screen.queryByRole('form', { name: ADD_BUTTON })).not.toBeInTheDocument();

    await user.click(within(alert).getByRole('button', { name: en.retry }));

    expect(await screen.findByRole('form', { name: ADD_BUTTON })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(listAccounts()).toHaveBeenCalledTimes(2);
  });
});

describe('the token guidance (U-A1)', () => {
  const CREATE_URL = 'https://github.com/settings/personal-access-tokens/new';

  it('links the way to a fine-grained token next to the hint, opening GitHub in a new tab', async () => {
    renderSection();
    await screen.findByLabelText(TOKEN_LABEL);

    const link = screen.getByRole('link', { name: en.platformAccountTokenCreateLink });
    expect(link).toHaveAttribute('href', CREATE_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('spells out the key steps in a small gray line under the link', async () => {
    renderSection();
    await screen.findByLabelText(TOKEN_LABEL);

    const steps = screen.getByText(en.platformAccountTokenSteps);
    expect(steps.textContent).toMatch(/Starring/);
    expect(steps.textContent).toMatch(/Watching/);
    // Small print: a caption, in the gray of the hint above it.
    expect(steps.className).toContain('MuiTypography-caption');
    expect(steps.className).not.toContain('MuiTypography-body1');
    // The link sits between the hint above it and the steps below it.
    const help = screen.getByText(en.platformAccountTokenHelp);
    const link = screen.getByRole('link', { name: en.platformAccountTokenCreateLink });
    expect(
      help.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the link follows the hint',
    ).toBeTruthy();
    expect(
      link.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the steps follow the link',
    ).toBeTruthy();
  });
});

describe('the tags of an account row (U-A6 and U-A7)', () => {
  it('tags the row with the platform of the account, once, next to the name', async () => {
    listAccounts().mockResolvedValue([account()]);
    renderSection();
    const link = await screen.findByRole('link', { name: 'The Octocat' });
    const row = link.closest('li');

    expect(row).not.toBeNull();
    const tag = within(row!).getByText('GitHub');
    // The platform name is rendered as a chip, not as plain text.
    expect(tag.closest('.MuiChip-root')).not.toBeNull();
    // The platform name is the tag now, and no longer a part of the
    // details line: it appears in the row exactly once.
    expect(within(row!).getAllByText('GitHub')).toHaveLength(1);
    // The tag sits beside the name, in the title area of the row.
    expect(
      link.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING,
      'the tag follows the name',
    ).toBeTruthy();
  });

  it('tags the row with the account type: personal for a user account', async () => {
    listAccounts().mockResolvedValue([account()]);
    renderSection();
    await screen.findByRole('link', { name: 'The Octocat' });

    expect(screen.getByText(en.platformAccountTypeUser)).toBeInTheDocument();
    expect(screen.queryByText(en.platformAccountTypeOrganization)).not.toBeInTheDocument();
  });

  it('tags the row with the account type: organization for an organization account', async () => {
    listAccounts().mockResolvedValue([account({ account_type: 'organization' })]);
    renderSection();
    await screen.findByRole('link', { name: 'The Octocat' });

    expect(screen.getByText(en.platformAccountTypeOrganization)).toBeInTheDocument();
    expect(screen.queryByText(en.platformAccountTypeUser)).not.toBeInTheDocument();
  });
});

describe('F-A1: the sign-in button', () => {
  it('sits beside the add form, marked with GitHub\'s own mark, ready to run', async () => {
    renderSection();

    const button = (await screen.findByRole('button', { name: OAUTH_BUTTON })) as HTMLButtonElement;
    // In the add form's row, next to the add button — never a submit of its own.
    expect(button.closest('form')).not.toBeNull();
    expect(button.type).toBe('button');
    expect(screen.getByRole('button', { name: ADD_BUTTON })).toBeInTheDocument();
    // GitHub's own mark on it.
    expect(button.querySelector('svg')).not.toBeNull();
    // Ready to run, unlike the add button that waits for a token.
    expect(button).toBeEnabled();
  });

  it('offers no sign-in while no platform supports accounts', async () => {
    listProviders().mockResolvedValue({ platforms: [] });
    renderSection();

    expect(await screen.findByText(en.platformAccountNoProviders)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: OAUTH_BUTTON })).not.toBeInTheDocument();
  });
});

describe('F-A2 and F-A8: the sign-in behind the button', () => {
  it('starts the browser flow, opens the authorization page and waits in a dialog that disables the button', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    renderSection();

    // Taken before the dialog opens: while it is up, the modal hides the
    // section behind it from the role queries.
    const button = await screen.findByRole('button', { name: OAUTH_BUTTON });
    await user.click(button);
    await waitFor(() => expect(oauthStart()).toHaveBeenCalledWith('web', undefined));
    expect(open).toHaveBeenCalledWith(OAUTH_AUTHORIZE_URL, '_blank', 'noopener,noreferrer');
    // The waiting dialog is up, with Cancel, and its button waits with it.
    expect(await screen.findByText(OAUTH_WAITING_WEB)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.cancel })).toBeInTheDocument();
    expect(button).toBeDisabled();
  });
});

describe('F-A3 and F-A9: a finished sign-in', () => {
  it('closes the dialog, refreshes the list and tells the account like a pasted token does', async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const added = account({ id: 'account-2', login: 'hubot', display_name: 'Hubot' });
    listAccounts().mockResolvedValueOnce([]).mockResolvedValue([added]);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    oauthPoll().mockResolvedValueOnce({ status: 'pending' }).mockResolvedValue({ status: 'success', account: added });
    const onToast = vi.fn();
    renderSection(onToast);

    await user.click(await screen.findByRole('button', { name: OAUTH_BUTTON }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    // The authorization page opened for the login.
    expect(open).toHaveBeenCalledWith(OAUTH_AUTHORIZE_URL, '_blank', 'noopener,noreferrer');
    // The dialog closed and its button came back.
    expect(screen.queryByText(OAUTH_WAITING_WEB)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: OAUTH_BUTTON })).toBeEnabled();
    // The list was read again and holds the account, rendered the way a pasted one is.
    expect(listAccounts()).toHaveBeenCalledTimes(2);
    const row = screen.getByRole('link', { name: 'Hubot' });
    expect(row).toHaveAttribute('href', added.profile_url);
    expect(within(row.closest('li') as HTMLElement).getByText('GitHub')).toBeInTheDocument();
    expect(within(row.closest('li') as HTMLElement).getByText(en.platformAccountTypeUser)).toBeInTheDocument();
    // The account is told the same way a pasted token is.
    expect(onToast).toHaveBeenCalledWith({ message: 'Account hubot added', type: 'success' });
    // The polls stopped with the finish.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(oauthPoll()).toHaveBeenCalledTimes(2);
  });
});

describe('F-A7: Cancel', () => {
  it('stops the login, closes the dialog and leaves the session to the server', async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    oauthPoll().mockResolvedValue({ status: 'pending' });
    renderSection();

    await user.click(await screen.findByRole('button', { name: OAUTH_BUTTON }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    // The authorization page opened for the login.
    expect(open).toHaveBeenCalledWith(OAUTH_AUTHORIZE_URL, '_blank', 'noopener,noreferrer');
    fireEvent.click(screen.getByRole('button', { name: en.cancel }));

    // The dialog closed and its button came back.
    expect(screen.queryByText(OAUTH_WAITING_WEB)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: OAUTH_BUTTON })).toBeEnabled();
    // The session was left alone: nothing was polled, and nothing but the polls speaks for it.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(oauthPoll()).not.toHaveBeenCalled();
  });
});

describe('MA: the username field of the sign-in', () => {
  const LOGIN_LABEL = en.platformAccountOAuthLoginLabel;

  it('offers the optional GitHub username beside the sign-in button, with its guidance', async () => {
    renderSection();

    const field = (await screen.findByLabelText(LOGIN_LABEL)) as HTMLInputElement;
    // Optional: it starts empty and enabled, ready without a token.
    expect(field.value).toBe('');
    expect(field).toBeEnabled();
    // The guidance the field carries, right under it.
    expect(screen.getByText(en.platformAccountOAuthLoginHelp)).toBeInTheDocument();
    // In the form of the section, beside the sign-in button.
    expect(field.closest('form')).not.toBeNull();
    expect(screen.getByRole('button', { name: OAUTH_BUTTON })).toBeInTheDocument();
  });

  it('starts the sign-in with the username the field holds', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    renderSection();

    await user.type(await screen.findByLabelText(LOGIN_LABEL), 'user-b');
    await user.click(screen.getByRole('button', { name: OAUTH_BUTTON }));

    await waitFor(() => expect(oauthStart()).toHaveBeenCalledWith('web', 'user-b'));
    expect(open).toHaveBeenCalledWith(OAUTH_AUTHORIZE_URL, '_blank', 'noopener,noreferrer');
    expect(await screen.findByText(OAUTH_WAITING_WEB)).toBeInTheDocument();
  });

  it('sends the username trimmed', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'open').mockReturnValue(null);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    renderSection();

    await user.type(await screen.findByLabelText(LOGIN_LABEL), '  user-b  ');
    await user.click(screen.getByRole('button', { name: OAUTH_BUTTON }));

    await waitFor(() => expect(oauthStart()).toHaveBeenCalledWith('web', 'user-b'));
  });

  it('sends no username while the field is empty', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'open').mockReturnValue(null);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    renderSection();

    await user.click(await screen.findByRole('button', { name: OAUTH_BUTTON }));

    await waitFor(() => expect(oauthStart()).toHaveBeenCalledWith('web', undefined));
  });

  it('submits nothing when Enter is pressed in the username field', async () => {
    const user = userEvent.setup();
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    renderSection();

    // A token is in the form too, so a leaked Enter would add it.
    await fillToken(user);
    await user.type(screen.getByLabelText(LOGIN_LABEL), 'user-b{Enter}');

    expect(add()).not.toHaveBeenCalled();
  });

  it('shows the multi-account guidance while the dialog waits, when an account is already in', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'open').mockReturnValue(null);
    listAccounts().mockResolvedValue([account()]);
    oauthStart().mockResolvedValue({ session_id: 'oauth-1', authorize_url: OAUTH_AUTHORIZE_URL });
    oauthPoll().mockResolvedValue({ status: 'pending' });
    renderSection();

    await user.click(await screen.findByRole('button', { name: OAUTH_BUTTON }));

    const expected = en.platformAccountOAuthSwitchHint
      .replace('{platform}', 'GitHub')
      .replace('{existing_login}', () => 'octocat');
    expect(await screen.findByText(expected)).toBeInTheDocument();
    expect(screen.getByText(OAUTH_WAITING_WEB)).toBeInTheDocument();
  });
});

describe('platformAccount* copy (contract §4.4)', () => {
  const SECTION_KEYS = [
    'platformAccountSectionTitle',
    'platformAccountSectionDescription',
    'platformAccountEmptyTitle',
    'platformAccountEmptyHint',
    'platformAccountNoProviders',
    'platformAccountLoadFailed',
    'platformAccountTokenLabel',
    'platformAccountTokenPlaceholder',
    'platformAccountTokenHelp',
    'platformAccountTokenCreateLink',
    'platformAccountTokenSteps',
    'platformAccountTypeUser',
    'platformAccountTypeOrganization',
    'platformAccountAddAndVerify',
    'platformAccountReverify',
    'platformAccountRemove',
    'platformAccountRemoveTitle',
    'platformAccountRemoveMessage',
    'platformAccountRemoveConfirm',
    'platformAccountNeverVerified',
    'platformAccountVerifiedAt',
    'platformAccountAdded',
    'platformAccountVerified',
    'platformAccountRemoved',
    'platformAccountOAuthButton',
    'platformAccountOAuthTitle',
    'platformAccountOAuthStarting',
    'platformAccountOAuthWaitingWeb',
    'platformAccountOAuthAuthorizeAgain',
    'platformAccountOAuthDeviceHint',
    'platformAccountOAuthDeviceCode',
    'platformAccountOAuthCopyCode',
    'platformAccountOAuthCodeCopied',
    'platformAccountOAuthCopyFailed',
    'platformAccountOAuthOpenDevicePage',
    'platformAccountOAuthWaitingDevice',
    'platformAccountOAuthExpired',
    'platformAccountOAuthDenied',
    'platformAccountOAuthFailed',
    'platformAccountOAuthLoginLabel',
    'platformAccountOAuthLoginHelp',
    'platformAccountOAuthSwitchHint',
  ];
  const sectionKeys = (): string[] => Object.keys(en).filter((key) => key.startsWith('platformAccount')).sort();
  const placeholders = (copy: string): string[] => [...copy.matchAll(/\{[a-zA-Z]+\}/g)].map((match) => match[0]).sort();

  it('defines exactly these keys in both languages', () => {
    expect(sectionKeys()).toEqual([...SECTION_KEYS].sort());
    expect(Object.keys(translations.zh).filter((key) => key.startsWith('platformAccount')).sort()).toEqual(sectionKeys());
  });

  it('uses the same placeholders in English and Chinese for every key', () => {
    for (const key of SECTION_KEYS) {
      const typed = key as TranslationKey;
      expect(placeholders(translations.zh[typed]), key).toEqual(placeholders(translations.en[typed]));
    }
  });

  it('adds no copy of its own for what a generic key already says', () => {
    // The section reuses the page's keys for these.
    expect(text('platform')).toBe('Platform');
    expect(text('retry')).toBe('Retry');
    expect(text('cancel')).toBe('Cancel');
    expect(text('saveMethodInstant')).toBe('Instant save');
  });
});
