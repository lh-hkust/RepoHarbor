import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

import { ToastQueue } from '../components/Toast';
import type { ToastItem } from '../components/Toast';

let nextId = 0;
function makeItems(count: number, type: ToastItem['type'] = 'info', prefix = 'Toast'): ToastItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: nextId++,
    message: `${prefix} ${i}`,
    type,
  }));
}

beforeEach(() => {
  nextId = 0;
});

describe('ToastQueue', () => {
  it('shows_all_toasts_when_5_or_fewer', async () => {
    const items = makeItems(3, 'info', 'Item');
    renderWithTheme(<ToastQueue items={items} onDismiss={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Item 0')).toBeInTheDocument();
    });
    expect(screen.getByText('Item 1')).toBeInTheDocument();
    expect(screen.getByText('Item 2')).toBeInTheDocument();
  });

  it('shows_max_5_visible_toasts_when_more_exist', async () => {
    const items = makeItems(10, 'info', 'Toast');
    renderWithTheme(<ToastQueue items={items} onDismiss={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Toast 0')).toBeInTheDocument();
    });
    expect(screen.getByText('Toast 4')).toBeInTheDocument();
    expect(screen.queryByText('Toast 5')).not.toBeInTheDocument();
    expect(screen.queryByText('Toast 9')).not.toBeInTheDocument();
  });

  it('prioritizes_error_toasts_over_non_error', async () => {
    const items: ToastItem[] = [
      ...makeItems(4, 'info', 'Info'),
      ...makeItems(4, 'error', 'Error'),
      ...makeItems(4, 'success', 'Success'),
    ];
    renderWithTheme(<ToastQueue items={items} onDismiss={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Error 0')).toBeInTheDocument();
    });
    expect(screen.getByText('Error 1')).toBeInTheDocument();
    expect(screen.getByText('Error 2')).toBeInTheDocument();
    expect(screen.getByText('Error 3')).toBeInTheDocument();
    expect(screen.queryByText('Success 0')).not.toBeInTheDocument();
    expect(screen.queryByText('Success 3')).not.toBeInTheDocument();
  });

  it('shows_all_error_toasts_when_fewer_than_max', async () => {
    const items: ToastItem[] = [
      ...makeItems(3, 'error', 'Err'),
      ...makeItems(5, 'info', 'Inf'),
    ];
    renderWithTheme(<ToastQueue items={items} onDismiss={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Err 0')).toBeInTheDocument();
    });
    expect(screen.getByText('Err 1')).toBeInTheDocument();
    expect(screen.getByText('Err 2')).toBeInTheDocument();
    expect(screen.queryByText('Inf 2')).not.toBeInTheDocument();
  });
});
