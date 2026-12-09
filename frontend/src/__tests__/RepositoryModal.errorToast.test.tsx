import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import { translations } from '../i18n';

function mockMatchMedia() {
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

const mockDocks = [
  { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
];

// Keep the real ApiRequestError class, mock only the api surface.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      getSettings: vi.fn().mockResolvedValue({}),
      createRepository: vi.fn().mockResolvedValue({ id: 'repo-1', url: 'https://github.com/test/repo' }),
      addRepoToDock: vi.fn().mockResolvedValue({}),
    },
  };
});

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    // Real English copy so category-driven messages are asserted verbatim.
    t: (key: string) => (translations.en as Record<string, string>)[key] ?? key,
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    docks: mockDocks,
  }),
}));

import { api, ApiRequestError } from '../api';
import { RepositoryModal } from '../components/RepositoryModal';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

async function submitWith(error: Error) {
  const user = userEvent.setup();
  vi.mocked(api.createRepository).mockRejectedValueOnce(error);
  const onToast = vi.fn();
  renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={onToast} />);
  const urlInput = screen.getByLabelText('Repository URL');
  await user.type(urlInput, 'https://github.com/test/repo');
  await user.click(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => {
    expect(onToast).toHaveBeenCalled();
  });
  return onToast;
}

describe('RepositoryModal error toast mapping (ER-01)', () => {
  it('rate limit failures show the localized retry hint with raw detail, as warning', async () => {
    const onToast = await submitWith(new ApiRequestError(
      'API rate limit exceeded, resets at 2027-01-01T00:00:00+00:00 (in 30 seconds)',
      'rate_limit',
      429,
    ));
    expect(onToast).toHaveBeenCalledTimes(1);
    const payload = onToast.mock.calls[0][0];
    expect(payload.type).toBe('warning');
    expect(payload.message).toContain('Retry in about 30 seconds');
    expect(payload.message).toContain('API rate limit exceeded, resets at 2027-01-01T00:00:00+00:00 (in 30 seconds)');
  });

  it('auth failures carry the check-token action routing to the settings sync tab', async () => {
    const onToast = await submitWith(new ApiRequestError(
      'authentication failed: bad credentials for github',
      'auth',
      401,
    ));
    expect(onToast).toHaveBeenCalledTimes(1);
    const payload = onToast.mock.calls[0][0];
    expect(payload.type).toBe('error');
    expect(payload.action).toEqual({ label: 'Check token', route: '/settings/sync' });
    expect(payload.message).toContain('Authentication failed. Check the platform token in Settings.');
    expect(payload.message).toContain('bad credentials for github');
  });
});
