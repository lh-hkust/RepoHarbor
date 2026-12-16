import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import type { GitRepository } from '../domain';

function mockRepo(id: string, url: string): GitRepository {
  return { id, url, protocol: 'https', platform: 'github', owner: 'test', repo: 'repo', repo_created_at: null, repo_updated_at: null, created_at: '' };
}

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

vi.mock('../utils/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('../api', () => ({
  api: {
    createRepository: vi.fn().mockResolvedValue(mockRepo('repo-1', 'https://github.com/test/repo')),
    addRepoToDock: vi.fn().mockResolvedValue({}),
    previewRepoIdentity: vi.fn().mockImplementation((url: string) => {
      const m = url.match(/\/([^/]+)\/([^/]+?)(?:\.git)?$/);
      const owner = m ? m[1] : 'unknown';
      const repo = m ? m[2] : 'unknown';
      return Promise.resolve({ owner, repo, short_name: `${owner}/${repo}`, platform: 'github' });
    }),
  },
  ApiRequestError: class ApiRequestError extends Error {
    readonly errorCategory?: string;
    readonly status?: number;
    constructor(message: string, errorCategory?: string, status?: number) {
      super(message);
      this.name = 'ApiRequestError';
      this.errorCategory = errorCategory;
      this.status = status;
    }
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    createNotification: vi.fn(),
  }),
}));

import { BatchAddReposModal } from '../components/BatchAddReposModal';
import { api } from '../api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.mocked(api.createRepository).mockReset();
  vi.mocked(api.addRepoToDock).mockReset();
  vi.mocked(api.previewRepoIdentity).mockReset();
  vi.mocked(api.createRepository).mockResolvedValue(mockRepo('repo-1', 'https://github.com/test/repo'));
  vi.mocked(api.addRepoToDock).mockResolvedValue({});
  vi.mocked(api.previewRepoIdentity).mockImplementation((url: string) => {
    const m = url.match(/\/([^/]+)\/([^/]+?)(?:\.git)?$/);
    const owner = m ? m[1] : 'unknown';
    const repo = m ? m[2] : 'unknown';
    return Promise.resolve({ owner, repo, short_name: `${owner}/${repo}`, platform: 'github' });
  });
});

beforeEach(() => {
  mockMatchMedia();
});

describe('BatchAddReposModal - Rendering', () => {
  it('renders dialog with title, URL input, and action buttons when open', () => {
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    expect(screen.getByText('batchAddReposTitle')).toBeInTheDocument();
    expect(screen.getByLabelText('batchAddUrlsLabel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'batchAddPreview' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'batchAddAll' })).toBeInTheDocument();
  });

  it('does not render dialog content when open is false', () => {
    renderWithTheme(
      <BatchAddReposModal open={false} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    expect(screen.queryByText('batchAddReposTitle')).not.toBeInTheDocument();
  });

  it('disables Preview and Add All buttons when URL input is empty', () => {
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    expect(screen.getByRole('button', { name: 'batchAddPreview' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'batchAddAll' })).toBeDisabled();
  });
});

describe('BatchAddReposModal - URL Parsing and Preview', () => {
  it('parses multiple newline-separated URLs and shows preview rows', async () => {
    // delay: null at setup drops the per-keystroke setTimeout(0) wait: these
    // are the longest inputs in the suite, and under the full-suite parallel
    // worker load the ~90 macro-task hops push the test over the default
    // 5000ms timeout. Applied to every userEvent setup in this file; the
    // raised per-case timeouts keep margin for a contended worker pool
    // (vitest 5 + jsdom 31 run a heavier environment than the old chain).
    const user = userEvent.setup({ delay: null });
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/a/repo\nhttps://github.com/b/repo\nhttps://github.com/c/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddPreview' }));

    await waitFor(() => {
      expect(screen.getByText('https://github.com/a/repo')).toBeInTheDocument();
      expect(screen.getByText('https://github.com/b/repo')).toBeInTheDocument();
      expect(screen.getByText('https://github.com/c/repo')).toBeInTheDocument();
    });

    const rows = document.querySelectorAll('tbody > tr');
    expect(rows.length).toBe(3);
  }, 15000);

  it('deduplicates URLs that differ only by trailing slash (case-insensitive)', async () => {
    // delay: null — same reasoning as the multi-URL test above.
    const user = userEvent.setup({ delay: null });
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo\nhttps://github.com/test/repo/\nHTTPS://GITHUB.COM/TEST/REPO');
    await user.click(screen.getByRole('button', { name: 'batchAddPreview' }));

    await waitFor(() => {
      expect(screen.getByText(/batchAddDuplicateRemoved/)).toBeInTheDocument();
    });

    const rows = document.querySelectorAll('tbody > tr');
    expect(rows.length).toBe(1);
  }, 15000);

  it('marks invalid URLs as conflict in preview', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'not-a-url');
    await user.click(screen.getByRole('button', { name: 'batchAddPreview' }));

    await waitFor(() => {
      expect(screen.getByText(/urlInvalidFormat/)).toBeInTheDocument();
    });

    const errorChips = document.querySelectorAll('.MuiChip-colorError');
    expect(errorChips.length).toBeGreaterThan(0);
  });

  it('shows valid URL with parsed name and no conflict', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/owner/repo.git');
    await user.click(screen.getByRole('button', { name: 'batchAddPreview' }));

    await waitFor(() => {
      const tableBody = document.querySelector('tbody');
      expect(tableBody).not.toBeNull();
      expect(within(tableBody!).getByText('https://github.com/owner/repo.git')).toBeInTheDocument();
      expect(within(tableBody!).getByText('owner/repo')).toBeInTheDocument();
      expect(screen.getByText('batchAddNoConflict')).toBeInTheDocument();
    });
  });

  it('handles mixed valid and invalid URLs in preview', async () => {
    const user = userEvent.setup({ delay: null });
    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/valid/repo\nnot-a-url\nhttps://gitlab.com/another/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddPreview' }));

    await waitFor(() => {
      expect(screen.getByText('https://github.com/valid/repo')).toBeInTheDocument();
      expect(screen.getByText('not-a-url')).toBeInTheDocument();
      expect(screen.getByText('https://gitlab.com/another/repo')).toBeInTheDocument();
    });

    const rows = document.querySelectorAll('tbody > tr');
    expect(rows.length).toBe(3);
  }, 15000);
});

describe('BatchAddReposModal - Concurrency', () => {
  it('limits concurrent API calls to max 5', async () => {
    let activeCalls = 0;
    let maxConcurrent = 0;

    vi.mocked(api.createRepository).mockImplementation((url: string) => {
      activeCalls++;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      return new Promise((resolve) => {
        setTimeout(() => {
          activeCalls--;
          resolve({ id: `repo-${url}`, url } as unknown as GitRepository);
        }, 50);
      });
    });

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    const urls = Array.from({ length: 7 }, (_, i) => `https://github.com/repo${i}/repo`).join('\n');
    fireEvent.change(textarea, { target: { value: urls } });
    fireEvent.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledTimes(7);
    }, { timeout: 10000 });

    expect(maxConcurrent).toBeLessThanOrEqual(5);
    expect(maxConcurrent).toBeGreaterThan(1);
  });

  it('passes AbortSignal to api.createRepository', async () => {
    vi.mocked(api.createRepository).mockResolvedValue({ id: 'repo-1', url: 'https://github.com/test/repo' } as unknown as GitRepository);

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'https://github.com/test/repo' } });
    fireEvent.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledWith(
        'https://github.com/test/repo',
        expect.any(AbortSignal)
      );
    });
  });
});

describe('BatchAddReposModal - Status Transitions', () => {
  it('transitions status from pending to adding to success', async () => {
    const user = userEvent.setup({ delay: null });
    let resolveCreate: ((value: GitRepository) => void) | null = null;

    vi.mocked(api.createRepository).mockImplementation((_url: string) => {
      return new Promise((resolve) => {
        resolveCreate = resolve;
      });
    });

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText('batchAddStatusAdding')).toBeInTheDocument();
    });

    resolveCreate!(mockRepo('repo-1', 'https://github.com/test/repo'));

    await waitFor(() => {
      expect(screen.getByText('batchAddStatusSuccess')).toBeInTheDocument();
    });
  });

  it('shows failed status when createRepository rejects', async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(api.createRepository).mockRejectedValue(new Error('Network error'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText(/batchAddStatusFailed/)).toBeInTheDocument();
    });
  });
});

describe('BatchAddReposModal - Retry Failed', () => {
  it('retries only failed repos when Retry Failed is clicked', async () => {
    const user = userEvent.setup({ delay: null });

    vi.mocked(api.createRepository)
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce(mockRepo('repo-2', 'https://github.com/b/repo'))
      .mockResolvedValueOnce(mockRepo('repo-1', 'https://github.com/a/repo'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/a/repo\nhttps://github.com/b/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText(/batchAddStatusFailed/)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'batchAddRetryFailed' }));

    await waitFor(() => {
      expect(api.createRepository).toHaveBeenCalledTimes(3);
    });

    expect(api.createRepository).toHaveBeenNthCalledWith(
      3,
      'https://github.com/a/repo',
      expect.any(AbortSignal)
    );
  }, 15000);

  it('shows Retry Failed button only when there are failures and adding is complete', async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(api.createRepository).mockRejectedValue(new Error('Network error'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');

    expect(screen.queryByRole('button', { name: 'batchAddRetryFailed' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'batchAddRetryFailed' })).toBeInTheDocument();
    });
  });
});

describe('BatchAddReposModal - Cancel', () => {
  it('aborts in-flight requests when Cancel is clicked', async () => {
    const user = userEvent.setup({ delay: null });
    let capturedSignal: AbortSignal | null = null;

    vi.mocked(api.createRepository).mockImplementation((_url: string, signal?: AbortSignal) => {
      capturedSignal = signal ?? null;
      return new Promise((_resolve, reject) => {
        if (signal) {
          signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }
      });
    });

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText('batchAddStatusAdding')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'batchAddCancel' }));

    await waitFor(() => {
      expect(capturedSignal?.aborted).toBe(true);
    });
  });

  it('shows Cancel button only during adding state', async () => {
    const user = userEvent.setup({ delay: null });

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );

    expect(screen.queryByRole('button', { name: 'batchAddCancel' })).not.toBeInTheDocument();

    vi.mocked(api.createRepository).mockImplementation(() => new Promise(() => {}));
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'batchAddCancel' })).toBeInTheDocument();
    });
  });
});

describe('BatchAddReposModal - Auto-close', () => {
  it('auto-closes dialog when all repos succeed', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();
    const onAdded = vi.fn();

    vi.mocked(api.createRepository).mockImplementation((url: string) => {
      return Promise.resolve(mockRepo(`repo-${url}`, url));
    });

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={onClose} dockId="dock1" onAdded={onAdded} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/a/repo\nhttps://github.com/b/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(onAdded).toHaveBeenCalled();
      expect(onClose).toHaveBeenCalled();
    });
  }, 15000);

  it('keeps dialog open when some repos fail', async () => {
    const user = userEvent.setup({ delay: null });
    const onClose = vi.fn();

    vi.mocked(api.createRepository)
      .mockResolvedValueOnce(mockRepo('repo-1', 'https://github.com/a/repo'))
      .mockRejectedValueOnce(new Error('Network error'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={onClose} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/a/repo\nhttps://github.com/b/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText(/batchAddStatusFailed/)).toBeInTheDocument();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'batchAddRetryFailed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'batchAddCloseAfterComplete' })).toBeInTheDocument();
  }, 15000);

  it('shows failure count message when repos fail', async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(api.createRepository).mockRejectedValue(new Error('Network error'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock1" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/a/repo\nhttps://github.com/b/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(screen.getByText(/batchAddFailedCount/)).toBeInTheDocument();
    });
  }, 15000);

  it('calls api.addRepoToDock with correct arguments after createRepository succeeds', async () => {
    const user = userEvent.setup({ delay: null });
    vi.mocked(api.createRepository).mockResolvedValue(mockRepo('repo-abc', 'https://github.com/test/repo'));

    renderWithTheme(
      <BatchAddReposModal open={true} onClose={vi.fn()} dockId="dock-xyz" onAdded={vi.fn()} />
    );
    const textarea = screen.getByLabelText('batchAddUrlsLabel') as HTMLTextAreaElement;
    await user.type(textarea, 'https://github.com/test/repo');
    await user.click(screen.getByRole('button', { name: 'batchAddAll' }));

    await waitFor(() => {
      expect(api.addRepoToDock).toHaveBeenCalledWith(
        'dock-xyz',
        'repo-abc',
        true,
        expect.any(AbortSignal)
      );
    });
  });
});
