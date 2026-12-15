import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test-utils';
import type { PreviewChange, SyncException } from '../domain';
import { SourceSyncConfirmModal } from '../components/SourceSyncConfirmModal';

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

const changes: PreviewChange[] = [
  { path: 'src/main.rs', kind: 'Add' },
  { path: 'src/lib.rs', kind: 'Modify' },
  { path: 'src/old.rs', kind: 'Delete' },
];

describe('SourceSyncConfirmModal (IN-08)', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('groups changes by kind with counts', () => {
    renderWithProviders(
      <SourceSyncConfirmModal changes={changes} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    // MockConfigProvider's t returns the key itself; counts are appended.
    expect(screen.getByText(/sourceSyncChangesToAdd/)).toBeInTheDocument();
    expect(screen.getByText(/sourceSyncChangesToModify/)).toBeInTheDocument();
    expect(screen.getByText(/sourceSyncChangesToDelete/)).toBeInTheDocument();
    expect(screen.getByText('src/main.rs')).toBeInTheDocument();
    expect(screen.getByText('src/old.rs')).toBeInTheDocument();
  });

  it('shows a no-changes note for an empty preview', () => {
    renderWithProviders(
      <SourceSyncConfirmModal changes={[]} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.getByText('sourceSyncNoChanges')).toBeInTheDocument();
  });

  it('invokes onConfirm when the user confirms', async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <SourceSyncConfirmModal changes={changes} onConfirm={onConfirm} onCancel={vi.fn()} />,
    );
    await user.click(screen.getByText('confirmSync'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('invokes onCancel when the user cancels', async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <SourceSyncConfirmModal changes={changes} onConfirm={vi.fn()} onCancel={onCancel} />,
    );
    await user.click(screen.getByText('cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('U4a: renders preview-detected exceptions as a warning block with item attribution', () => {
    const exceptions: SyncException[] = [
      { kind: 'MassDeletion', deleted_count: 3, total_count: 4, ratio: 0.75 },
    ];
    renderWithProviders(
      <SourceSyncConfirmModal
        changes={changes}
        exceptions={exceptions}
        itemName="harbor-core (main)"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // Warning block: title, the formatted exception line and the risk note.
    expect(screen.getByText('exceptionsDetected')).toBeInTheDocument();
    expect(screen.getByText(/exceptionMassDeletion/)).toBeInTheDocument();
    expect(screen.getByText('sourceSyncExceptionsRisk')).toBeInTheDocument();
    // Item attribution for the previewed repository, rendered in the title
    // (T2: the weak subtitle moved up into the DialogTitle).
    expect(screen.getByText('harbor-core (main) — sourceSyncConfirmTitle')).toBeInTheDocument();
  });

  it('U4a: keeps the changes list usable when exceptions are present', () => {
    const exceptions: SyncException[] = [
      { kind: 'MassDeletion', deleted_count: 3, total_count: 4, ratio: 0.75 },
    ];
    renderWithProviders(
      <SourceSyncConfirmModal
        changes={changes}
        exceptions={exceptions}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // The underlying changes are still grouped and listed for judgment.
    expect(screen.getByText('src/old.rs')).toBeInTheDocument();
    expect(screen.getByText(/sourceSyncChangesToDelete/)).toBeInTheDocument();
  });

  it('U4a: renders no warning block when no exceptions are passed', () => {
    renderWithProviders(
      <SourceSyncConfirmModal changes={changes} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.queryByText('exceptionsDetected')).not.toBeInTheDocument();
    expect(screen.queryByText('sourceSyncExceptionsRisk')).not.toBeInTheDocument();
  });
});

/**
 * T2: the confirm dialog titles itself with the previewed item's
 * repository attribution (DbItemNamer shape) when the caller resolves one;
 * the old weak subtitle no longer renders as a standalone node.
 */
describe('SourceSyncConfirmModal (T2 title attribution)', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('renders the dialog title with the item attribution and no separate subtitle', () => {
    renderWithProviders(
      <SourceSyncConfirmModal
        changes={changes}
        itemName="octocat/hello-world (main)"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    // MockConfigProvider's t returns the key itself, so the title reads
    // "<itemName> — <title key>".
    expect(screen.getByText(/octocat\/hello-world \(main\) — sourceSyncConfirmTitle/)).toBeInTheDocument();
    // The attribution no longer renders as its own subtitle node — only
    // inside the title string.
    expect(screen.queryByText('octocat/hello-world (main)')).not.toBeInTheDocument();
  });

  it('renders the plain title without itemName', () => {
    renderWithProviders(
      <SourceSyncConfirmModal changes={changes} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.getByText('sourceSyncConfirmTitle')).toBeInTheDocument();
  });
});
