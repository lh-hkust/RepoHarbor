import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../test-utils';
import type { ReleaseSyncPreview } from '../domain';
import { ReleaseSyncPreviewModal } from '../components/ReleaseSyncPreviewModal';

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

const preview: ReleaseSyncPreview = {
  to_download: [{ path: 'v1.0.0/app.zip', size: 10, status: 'ToDownload' }],
  to_delete: [],
  unchanged: [],
  total_download_count: 1,
  total_delete_count: 0,
  total_unchanged_count: 0,
  total_download_size: 10,
  total_delete_size: 0,
  requires_secondary_confirmation: false,
  checksum_protection_enabled: false,
};

/**
 * T2: the release preview modal titles itself with the previewed item's
 * repository attribution (DbItemNamer shape) when the caller resolves one.
 */
describe('ReleaseSyncPreviewModal (T2 title attribution)', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('renders the dialog title with the item attribution', () => {
    renderWithProviders(
      <ReleaseSyncPreviewModal
        preview={preview}
        previewId="pv-1"
        itemName="octocat/hello-world (main)"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // MockConfigProvider's t returns the key itself, so the title reads
    // "<itemName> — <title key>".
    expect(screen.getByText(/octocat\/hello-world \(main\) — releaseSyncPreviewTitle/)).toBeInTheDocument();
    // The rest of the modal keeps rendering unchanged.
    expect(screen.getByText('v1.0.0/app.zip')).toBeInTheDocument();
    expect(screen.getByText('confirmSync')).toBeInTheDocument();
  });

  it('renders the plain title without itemName', () => {
    renderWithProviders(
      <ReleaseSyncPreviewModal
        preview={preview}
        previewId="pv-1"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByText('releaseSyncPreviewTitle')).toBeInTheDocument();
    expect(screen.queryByText(/octocat/)).not.toBeInTheDocument();
  });
});
