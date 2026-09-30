import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';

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
  { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
];

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    createRepository: vi.fn().mockResolvedValue({ id: 'repo-1', url: 'https://github.com/test/repo' }),
    addRepoToDock: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    docks: mockDocks,
  }),
}));

import { RepositoryModal } from '../components/RepositoryModal';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('RepositoryModal', () => {
  it('renders form fields: URL input and dock selector', () => {
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByText('addRepository')).toBeInTheDocument();
    expect(screen.getByLabelText('repositoryUrl')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
  });

  it('Add button is disabled when URL is empty', () => {
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
  });

  it('typing URL and clicking Add calls api.createRepository and api.addRepoToDock', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);

    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledWith('https://github.com/test/repo');
      expect(api.addRepoToDock).toHaveBeenCalledWith('dock1', 'repo-1', true);
    });
  });

  it('shows path conflict error when createRepository throws "Path conflict"', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    vi.mocked(api.createRepository).mockRejectedValueOnce(new Error('Path conflict detected'));

    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(screen.getByText('pathConflictDetected')).toBeInTheDocument();
    });
  });

  it('shows toast error for non-path-conflict errors', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    const onToast = vi.fn();
    vi.mocked(api.createRepository).mockRejectedValueOnce(new Error('Network error'));

    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={onToast} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });
  });

  it('shows SSH rejection message for git@ URLs', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'git@github.com:owner/repo.git');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(screen.getByText('urlInvalidSsh')).toBeInTheDocument();
    });
  });

  it('shows format error for non-URL strings', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'not-a-valid-url');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(screen.getByText('urlInvalidFormat')).toBeInTheDocument();
    });
  });

  it('shows no-newlines error for URL containing spaces', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'https://github.com/owner/repo with spaces');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(screen.getByText('urlNoNewlines')).toBeInTheDocument();
    });
  });

  it('accepts HTTPS URL without validation error', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'https://github.com/owner/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledWith('https://github.com/owner/repo');
    });
  });

  it('accepts HTTP URL without validation error', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'http://gitlab.com/owner/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledWith('http://gitlab.com/owner/repo');
    });
  });

  it('accepts uppercase HTTPS scheme (case-insensitive)', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    const urlInput = screen.getByLabelText('repositoryUrl');
    await user.type(urlInput, 'HTTPS://github.com/owner/repo');
    await user.click(screen.getByRole('button', { name: 'add' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledWith('HTTPS://github.com/owner/repo');
    });
  });

  it('shows no error message when URL is empty and Add is disabled', () => {
    renderWithTheme(<RepositoryModal onClose={vi.fn()} onToast={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'add' })).toBeDisabled();
    expect(screen.queryByText('urlInvalidFormat')).not.toBeInTheDocument();
    expect(screen.queryByText('urlInvalidSsh')).not.toBeInTheDocument();
    expect(screen.queryByText('urlNoNewlines')).not.toBeInTheDocument();
  });
});
