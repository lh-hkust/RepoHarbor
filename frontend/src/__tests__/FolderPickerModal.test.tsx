import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test-utils';

vi.mock('../utils/platform', () => ({
  isWindowsPlatform: () => false,
}));

const { mockDirEntries } = vi.hoisted(() => ({
  mockDirEntries: [
    { name: 'folder1', is_dir: true },
    { name: 'folder2', is_dir: true },
    { name: 'docs', is_dir: true },
    { name: 'projects', is_dir: true },
    { name: 'file1.txt', is_dir: false },
  ],
}));

vi.mock('../api', () => ({
  api: {
    systemBrowse: vi.fn().mockResolvedValue(mockDirEntries),
    systemCanonical: vi.fn().mockResolvedValue({ path: '/' }),
    listDrives: vi.fn().mockResolvedValue([]),
    systemMkdir: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
  useParams: () => ({}),
}));

import { FolderPickerModal } from '../components/FolderPickerModal';
import { api } from '../api';

function mockLocalStorage() {
  const store: Record<string, string> = {};
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); },
    key: (i: number) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
  });
}

beforeEach(() => {
  mockLocalStorage();
  vi.mocked(api.systemBrowse).mockResolvedValue(mockDirEntries as never);
  vi.mocked(api.systemCanonical).mockResolvedValue({ path: '/' } as never);
  vi.mocked(api.listDrives).mockResolvedValue([] as never);
  vi.mocked(api.systemMkdir).mockResolvedValue({} as never);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('FolderPickerModal search', () => {
  it('search_box_filters_folder_list', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FolderPickerModal onSelect={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('folder1')).toBeInTheDocument();
    });
    expect(screen.getByText('folder2')).toBeInTheDocument();
    expect(screen.getByText('docs')).toBeInTheDocument();
    expect(screen.getByText('projects')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('searchFolders');
    await user.type(searchInput, 'folder');

    expect(screen.getByText('folder1')).toBeInTheDocument();
    expect(screen.getByText('folder2')).toBeInTheDocument();
    expect(screen.queryByText('docs')).not.toBeInTheDocument();
    expect(screen.queryByText('projects')).not.toBeInTheDocument();
  });

  it('search_box_shows_no_results_when_no_match', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FolderPickerModal onSelect={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('folder1')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('searchFolders');
    await user.type(searchInput, 'xyznomatch');

    expect(screen.getByText('noFoldersFound')).toBeInTheDocument();
    expect(screen.queryByText('folder1')).not.toBeInTheDocument();
  });

  it('search_cleared_shows_all_folders_again', async () => {
    const user = userEvent.setup();
    renderWithProviders(<FolderPickerModal onSelect={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('folder1')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText('searchFolders');
    await user.type(searchInput, 'folder');
    expect(screen.queryByText('docs')).not.toBeInTheDocument();

    await user.clear(searchInput);
    expect(screen.getByText('folder1')).toBeInTheDocument();
    expect(screen.getByText('docs')).toBeInTheDocument();
  });
});

describe('FolderPickerModal recent paths', () => {
  it('recent_paths_displayed_from_localStorage', async () => {
    localStorage.setItem(
      'repoharbor:recent-folder-paths',
      JSON.stringify(['/home/user', '/opt/repos'])
    );
    renderWithProviders(<FolderPickerModal onSelect={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('/home/user')).toBeInTheDocument();
    });
    expect(screen.getByText('/opt/repos')).toBeInTheDocument();
  });

  it('no_recent_paths_section_when_empty', async () => {
    renderWithProviders(<FolderPickerModal onSelect={vi.fn()} onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('folder1')).toBeInTheDocument();
    });

    expect(screen.queryByText('recentPaths')).not.toBeInTheDocument();
  });
});
