import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        statusSuccess: 'Success',
        statusPending: 'Pending',
        statusCancelled: 'Cancelled',
      };
      return map[key] || key;
    },
  }),
}));

import { StatusCell } from '../components/StatusCell';

describe('StatusCell', () => {
  it('renders success status with label', () => {
    render(<StatusCell status="success" />);
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Success');
  });

  it('renders pending status', () => {
    render(<StatusCell status="pending" />);
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Pending');
  });

  it('falls back to cancelled for unknown status', () => {
    render(<StatusCell status="unknown" />);
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', 'Cancelled');
  });
});
