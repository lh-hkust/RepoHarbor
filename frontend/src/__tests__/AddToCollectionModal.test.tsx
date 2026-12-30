import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api, ApiRequestError } from '../api';
import type { Collection, RepositoryListItem } from '../domain';
import { renderWithTheme } from '../test-utils';
import { AddToCollectionModal } from '../components/AddToCollectionModal';
import type { TranslateFn } from '../utils/errorMapping';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listCollections: vi.fn(),
      createCollection: vi.fn(),
      addReposToCollection: vi.fn().mockResolvedValue({ added: 1, skipped: 0 }),
    },
  };
});

/** The real English dictionary: assertions check the copy users see. */
const t: TranslateFn = (key) => translations.en[key as TranslationKey] ?? key;

function fleet(id: string, overrides: Partial<Collection> = {}): Collection {
  return {
    id,
    parent_id: null,
    name: id,
    position: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    repo_count: 0,
    repo_count_recursive: 0,
    ...overrides,
  };
}

const firmware = fleet('a', { name: 'Firmware', repo_count: 2 });
const tools = fleet('b', { name: 'Tools', repo_count: 1 });

function repo(id: string): RepositoryListItem {
  return {
    id,
    url: `https://github.com/octocat/${id}`,
    protocol: 'https',
    platform: 'github',
    owner: 'octocat',
    repo: id,
    repo_created_at: null,
    repo_updated_at: null,
    created_at: '',
    total_size: 1024,
    sync_item_count: 1,
    dock_names: ['Default'],
    aggregated_status: 'synced',
    has_dirty_items: false,
    all_paused: false,
    has_active_tasks: false,
  };
}

const repos = [repo('r1'), repo('r2')];

const onToast = vi.fn();
const onClose = vi.fn();
const onAdded = vi.fn();

function renderModal(open = true) {
  return renderWithTheme(
    <AddToCollectionModal
      open={open}
      repos={repos}
      t={t}
      onToast={onToast}
      onClose={onClose}
      onAdded={onAdded}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  onToast.mockClear();
  onClose.mockClear();
  onAdded.mockClear();
  vi.mocked(api.listCollections).mockResolvedValue([firmware, tools]);
  vi.mocked(api.createCollection).mockImplementation(async ({ name }) => fleet(`new-${name}`, { name }));
  // The fake server counts the whole payload as newly added.
  vi.mocked(api.addReposToCollection).mockImplementation(async (_id, ids) => ({ added: ids.length, skipped: 0 }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('AddToCollectionModal (C4-A4, §5.3)', () => {
  it('lists the fleets when it opens and names the selected repository count', async () => {
    renderModal();

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await screen.findByText('Firmware');
    await screen.findByText('Tools');
    expect(screen.getByText('2 repositories selected')).toBeInTheDocument();
    expect(api.listCollections).toHaveBeenCalledTimes(1);
  });

  it('does not read the fleet list while closed', () => {
    renderModal(false);

    expect(api.listCollections).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('adds every repository to the clicked fleet, toasts and closes', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByText('Firmware');

    await user.click(screen.getByText('Firmware'));

    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('a', ['r1', 'r2']));
    expect(onToast).toHaveBeenCalledWith({ message: 'Added 2 repositories (0 already members)', type: 'success' });
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('search narrows the list and the no-match copy shows for a dead end', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByText('Firmware');

    await user.type(screen.getByPlaceholderText('Search fleets'), 'tool');
    await waitFor(() => expect(screen.queryByText('Firmware')).not.toBeInTheDocument());
    expect(screen.getByText('Tools')).toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText('Search fleets'));
    await user.type(screen.getByPlaceholderText('Search fleets'), 'nope');
    await waitFor(() => expect(screen.getByText('No fleet matches the search')).toBeInTheDocument());
  });

  it('creates a new fleet and takes the repositories in on the spot', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByText('Firmware');

    await user.type(screen.getByPlaceholderText('Fleet name'), 'Emulators');
    await user.click(screen.getByRole('button', { name: 'Create & add' }));

    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith({ name: 'Emulators' }));
    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('new-Emulators', ['r1', 'r2']));
    expect(onToast).toHaveBeenCalledWith({ message: 'Added 2 repositories (0 already members)', type: 'success' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open with the conflict copy when the name is taken', async () => {
    const user = userEvent.setup();
    vi.mocked(api.createCollection).mockRejectedValueOnce(
      new ApiRequestError('Collection "Firmware" already exists at this level', 'conflict', 409, 'collection_name_conflict'),
    );
    renderModal();
    await screen.findByText('Firmware');

    await user.type(screen.getByPlaceholderText('Fleet name'), 'Firmware');
    await user.click(screen.getByRole('button', { name: 'Create & add' }));

    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('warning');
    expect(toast.message).toContain('A fleet with this name already exists at this level. Choose another name.');
    // The dialog stays open — the name can be corrected or a row picked.
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('shows the no-fleets hint when the library has no fleet yet', async () => {
    vi.mocked(api.listCollections).mockResolvedValueOnce([]);
    renderModal();

    expect(await screen.findByText('No fleets yet — create one below')).toBeInTheDocument();
  });

  it('renders a load failure with a retry that recovers the list', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCollections)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce([firmware, tools]);
    renderModal();

    expect(await screen.findByText('Failed to load fleets')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry' });
    await user.click(retry);

    await screen.findByText('Firmware');
    expect(screen.queryByText('Failed to load fleets')).not.toBeInTheDocument();
  });

  it('closes through the cancel button without any request', async () => {
    const user = userEvent.setup();
    renderModal();
    await screen.findByText('Firmware');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.addReposToCollection).not.toHaveBeenCalled();
    expect(api.createCollection).not.toHaveBeenCalled();
  });
});
