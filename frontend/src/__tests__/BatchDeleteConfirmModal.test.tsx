import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import { api } from '../api';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { BatchDeleteConfirmModal } from '../components/BatchDeleteConfirmModal';
import type { RepositoryListItem } from '../domain';

vi.mock('../api', () => ({
  api: {
    getDeletePreview: vi.fn().mockResolvedValue({
      sync_item_count: 2,
      task_count: 3,
      total_size: 1024,
    }),
    deleteRepository: vi.fn().mockResolvedValue({ task_id: null }),
  },
}));

// Real English translations so assertions cover the rendered copy.
// `mock` prefix keeps the hoisted vi.mock factory able to reference it.
const mockT = (key: TranslationKey) => translations.en[key] ?? key;
vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({ t: mockT }),
}));

const mockRepos: RepositoryListItem[] = [
  {
    id: 'repo-1', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
    owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 1024, sync_item_count: 2, dock_names: ['Default'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

function renderModal(onConfirm = vi.fn()) {
  renderWithTheme(
    <BatchDeleteConfirmModal
      open
      onClose={vi.fn()}
      repos={mockRepos}
      onConfirm={onConfirm}
    />,
  );
  return { onConfirm };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('BatchDeleteConfirmModal local file protection (UF-14)', () => {
  it('renders the delete-files checkbox unchecked by default', async () => {
    renderModal();
    await waitFor(() => {
      expect(screen.getByRole('checkbox')).toBeInTheDocument();
    });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('deletes without local files by default (deleteRepository called with false)', async () => {
    const user = userEvent.setup();
    const { onConfirm } = renderModal();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /delete all/i })).toBeEnabled();
    });
    await user.click(screen.getByRole('button', { name: /delete all/i }));

    await waitFor(() => {
      expect(api.deleteRepository).toHaveBeenCalledTimes(1);
    });
    expect(api.deleteRepository).toHaveBeenCalledWith('repo-1', false, expect.anything());
    expect(onConfirm).toHaveBeenCalledWith(
      expect.objectContaining({ succeeded: 1, failed: 0, blocked: 0 }),
    );
  });

  it('deletes local files only when the user opts in', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /delete all/i })).toBeEnabled();
    });
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /delete all/i }));

    await waitFor(() => {
      expect(api.deleteRepository).toHaveBeenCalledTimes(1);
    });
    expect(api.deleteRepository).toHaveBeenCalledWith('repo-1', true, expect.anything());
  });

  it('shows the local file warning with the aggregate size only when checked', async () => {
    const user = userEvent.setup();
    renderModal();
    await waitFor(() => {
      expect(screen.getByRole('checkbox')).toBeInTheDocument();
    });
    // Warning hidden while unchecked.
    expect(screen.queryByText(/permanently delete the local mirror files/i)).toBeNull();
    await user.click(screen.getByRole('checkbox'));
    expect(screen.getByText(/permanently delete the local mirror files/i)).toBeInTheDocument();
    expect(screen.getByText(/~1\.0 KB/i)).toBeInTheDocument();
  });

  it('reports real failure counts to onConfirm instead of unconditional success', async () => {
    vi.mocked(api.deleteRepository).mockRejectedValueOnce(new Error('backend said no'));
    const user = userEvent.setup();
    const { onConfirm } = renderModal();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /delete all/i })).toBeEnabled();
    });
    await user.click(screen.getByRole('button', { name: /delete all/i }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(
        expect.objectContaining({ succeeded: 0, failed: 1, blocked: 0 }),
      );
    });
  });
});
