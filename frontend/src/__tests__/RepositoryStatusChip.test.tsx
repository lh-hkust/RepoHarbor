import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import { RepositoryStatusChip } from '../components/RepositoryStatusChip';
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
  }),
}));

describe('RepositoryStatusChip (T17/IN-25/VI-31 localized + tinted drawer chip)', () => {
  it.each([
    ['synced', 'statusSynced'],
    ['partial', 'statusPartial'],
    ['failed', 'statusFailed'],
    ['not_synced', 'statusNotSynced'],
  ])('renders localized label for %s', (status, expectedKey) => {
    renderWithTheme(<RepositoryStatusChip status={status} />);
    expect(screen.getByText(expectedKey)).toBeInTheDocument();
  });

  it('renders no raw English enum text for any known status', () => {
    for (const status of ['synced', 'partial', 'failed', 'not_synced']) {
      const { unmount } = renderWithTheme(<RepositoryStatusChip status={status} />);
      expect(screen.queryByText(status)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('falls back to the not-synced wording for unknown statuses', () => {
    renderWithTheme(<RepositoryStatusChip status="whatever-else" />);
    expect(screen.getByText('statusNotSynced')).toBeInTheDocument();
  });

  it('uses the canonical i18n keys so zh shows 已同步/未同步 etc.', () => {
    // The chip's key map must point at the exact translation keys that
    // RepoRow uses, keeping drawer and row wording identical.
    expect(translations.zh.statusSynced).toBe('已同步');
    expect(translations.zh.statusNotSynced).toBe('未同步');
    expect(translations.zh.statusPartial).toBe('部分同步');
    expect(translations.zh.statusFailed).toBe('失败');
    expect(translations.en.statusSynced).toBe('Synced');
    expect(translations.en.statusNotSynced).toBe('Not Synced');
  });
});
