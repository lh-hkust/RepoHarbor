import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { screen, act, fireEvent } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import { setupFakeTimers, advanceTimersByMs } from './helpers/timerHelpers';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

import { ToastQueue } from '../components/Toast';
import type { ToastItem } from '../components/Toast';

const formatRetryIn = (seconds: number) => `Retry in ${seconds}s`;

setupFakeTimers();

/** A stateful wrapper so a dismissal actually removes the item, like App does. */
function ToastHarness({ initialItems }: { initialItems: ToastItem[] }) {
  const [items, setItems] = useState(initialItems);
  return (
    <ToastQueue
      items={items}
      onDismiss={(id) => setItems(prev => prev.filter(i => i.id !== id))}
      formatRetryIn={formatRetryIn}
    />
  );
}

describe('ToastQueue rate-limit countdown', () => {
  it('ticks the countdown every second and dismisses the toast at zero', async () => {
    renderWithTheme(
      <ToastHarness initialItems={[{ id: 1, message: 'Rate limited by the platform.', type: 'warning', retryAfter: 3 }]} />,
    );
    expect(screen.getByText('Retry in 3s')).toBeInTheDocument();
    await act(async () => { await advanceTimersByMs(1000); });
    expect(screen.getByText('Retry in 2s')).toBeInTheDocument();
    await act(async () => { await advanceTimersByMs(1000); });
    expect(screen.getByText('Retry in 1s')).toBeInTheDocument();
    await act(async () => { await advanceTimersByMs(1000); });
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
    expect(screen.queryByText('Rate limited by the platform.')).not.toBeInTheDocument();
  });

  it('keeps a countdown toast on screen past the type default auto-hide', async () => {
    renderWithTheme(
      <ToastHarness initialItems={[{ id: 1, message: 'Rate limited.', type: 'warning', retryAfter: 8 }]} />,
    );
    // A plain warning toast auto-hides after 5s; the retry window owns the
    // lifetime instead, so the countdown must still be visible at 5s.
    await act(async () => { await advanceTimersByMs(5000); });
    expect(screen.getByText('Rate limited.')).toBeInTheDocument();
    expect(screen.getByText('Retry in 3s')).toBeInTheDocument();
  });

  it('runs several countdown toasts side by side and settles each at its own zero', async () => {
    renderWithTheme(
      <ToastHarness initialItems={[
        { id: 1, message: 'First limit.', type: 'warning', retryAfter: 2 },
        { id: 2, message: 'Second limit.', type: 'warning', retryAfter: 4 },
      ]} />,
    );
    await act(async () => { await advanceTimersByMs(2000); });
    expect(screen.queryByText('First limit.')).not.toBeInTheDocument();
    expect(screen.getByText('Second limit.')).toBeInTheDocument();
    expect(screen.getByText('Retry in 2s')).toBeInTheDocument();
    await act(async () => { await advanceTimersByMs(2000); });
    expect(screen.queryByText('Second limit.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
  });

  it('stops the countdown when the toast is dismissed manually', async () => {
    renderWithTheme(
      <ToastHarness initialItems={[{ id: 1, message: 'Rate limited.', type: 'warning', retryAfter: 30 }]} />,
    );
    expect(screen.getByText('Retry in 30s')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
    // The interval is destroyed with the toast: time keeps passing silently.
    await act(async () => { await advanceTimersByMs(10_000); });
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
  });

  it('renders toasts without a retry window exactly as before', async () => {
    const onDismiss = vi.fn();
    renderWithTheme(
      <ToastQueue items={[{ id: 3, message: 'Plain info', type: 'info' }]} onDismiss={onDismiss} formatRetryIn={formatRetryIn} />,
    );
    expect(screen.getByText('Plain info')).toBeInTheDocument();
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
    // The default info auto-hide (4s) still applies untouched.
    await act(async () => { await advanceTimersByMs(4100); });
    expect(onDismiss).toHaveBeenCalledWith(3);
  });

  it('falls back to the plain toast when no countdown formatter is provided', async () => {
    const onDismiss = vi.fn();
    renderWithTheme(
      <ToastQueue items={[{ id: 1, message: 'Rate limited.', type: 'warning', retryAfter: 30 }]} onDismiss={onDismiss} />,
    );
    expect(screen.getByText('Rate limited.')).toBeInTheDocument();
    expect(screen.queryByText(/Retry in/)).not.toBeInTheDocument();
    // Without a formatter the countdown is inactive, so the default warning
    // auto-hide (5s) governs the toast.
    await act(async () => { await advanceTimersByMs(5100); });
    expect(onDismiss).toHaveBeenCalledWith(1);
  });
});
