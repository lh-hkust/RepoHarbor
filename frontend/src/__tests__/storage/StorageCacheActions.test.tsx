import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StorageCacheActions } from '../../components/storage/StorageCacheActions';
import type { StorageCacheActionsProps } from '../../components/storage/StorageCacheActions';

const t = (key: TranslationKey) => translations.en[key];

const mockClearCache = vi.hoisted(() => vi.fn());
vi.mock('../../api', () => ({ api: { clearCache: mockClearCache } }));

beforeEach(() => {
  mockClearCache.mockReset();
});

function renderActions(props: Partial<StorageCacheActionsProps> = {}) {
  return renderWithTheme(<StorageCacheActions t={t} {...props} />);
}

describe('StorageCacheActions', () => {
  it('asks for confirmation before clearing the cache', async () => {
    const user = userEvent.setup();
    renderActions({ cacheSize: 972_900_000 });
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(
      screen.getByText(translations.en.storageClearCacheConfirmMsg.replace('{size}', formatSize(972_900_000))),
    ).toBeTruthy();
    expect(mockClearCache).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: translations.en.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mockClearCache).not.toHaveBeenCalled();
  });

  it('clears the cache and reports the freed size', async () => {
    const user = userEvent.setup();
    const result = { freed_bytes: 1_048_576, last_cache_cleanup: '2026-12-14 12:30:00' };
    mockClearCache.mockResolvedValueOnce(result);
    const onCleared = vi.fn();
    renderActions({ cacheSize: 972_900_000, onCleared });
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    await waitFor(() => expect(mockClearCache).toHaveBeenCalledTimes(1));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(translations.en.cacheCleared.replace('{size}', formatSize(1_048_576)));
    expect(onCleared).toHaveBeenCalledWith(result);
  });

  it('shows the error returned by the server', async () => {
    const user = userEvent.setup();
    mockClearCache.mockRejectedValueOnce(new Error('Cache clear is only allowed from localhost'));
    renderActions();
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      translations.en.storageClearCacheFailedDetail.replace(
        '{message}',
        'Cache clear is only allowed from localhost',
      ),
    );
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the running hint for running or conflict errors', async () => {
    const user = userEvent.setup();
    mockClearCache.mockRejectedValueOnce(new Error('another sync is still running'));
    renderActions();
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    expect(await screen.findByRole('alert')).toHaveTextContent(translations.en.cacheClearRunning);
    // A conflict error follows the same branch.
    mockClearCache.mockRejectedValueOnce(new Error('conflict with a running sync'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    expect(await screen.findByRole('alert')).toHaveTextContent(translations.en.cacheClearRunning);
  });

  it('disables the button while clearing', async () => {
    const user = userEvent.setup();
    let resolveClear: (value: { freed_bytes: number; last_cache_cleanup: string }) => void = () => {};
    mockClearCache.mockImplementationOnce(
      () =>
        new Promise<{ freed_bytes: number; last_cache_cleanup: string }>((resolve) => {
          resolveClear = resolve;
        }),
    );
    renderActions();
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button')).toBeDisabled();
    resolveClear({ freed_bytes: 1024, last_cache_cleanup: '2026-12-14 12:30:00' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: translations.en.clearCacheNow })).toBeEnabled(),
    );
  });

  it('calls clearCache exactly once on confirm and surfaces the failure hint', async () => {
    const user = userEvent.setup();
    mockClearCache.mockResolvedValueOnce({ freed_bytes: 1_048_576, last_cache_cleanup: '2026-12-14 12:30:00' });
    renderActions();
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    await waitFor(() => expect(mockClearCache).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // A fresh round that fails shows the error hint instead of a success line.
    mockClearCache.mockRejectedValueOnce(new Error('cache service unavailable'));
    await user.click(screen.getByRole('button', { name: translations.en.clearCacheNow }));
    await user.click(screen.getByRole('button', { name: translations.en.confirm }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      translations.en.storageClearCacheFailedDetail.replace('{message}', 'cache service unavailable'),
    );
    expect(mockClearCache).toHaveBeenCalledTimes(2);
  });
});
