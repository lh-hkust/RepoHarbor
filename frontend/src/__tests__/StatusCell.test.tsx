import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/StatusCell.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        statusSuccess: 'Success',
        statusPending: 'Pending',
        statusCancelled: 'Cancelled',
        statusFailed: 'Failed',
        statusRunning: 'Running',
        statusInterrupted: 'Interrupted',
      };
      return map[key] || key;
    },
  }),
}));

import { StatusCell } from '../components/StatusCell';

describe('StatusCell', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should import Chip from @mui/material', () => {
    expect(componentContent).toContain('Chip');
  });

  it('should not contain CheckCircleSvg', () => {
    expect(componentContent).not.toContain('CheckCircleSvg');
  });

  it('renders success status with label', () => {
    render(<StatusCell status="success" />);
    expect(screen.getByText('Success')).toBeInTheDocument();
  });

  it('renders pending status', () => {
    render(<StatusCell status="pending" />);
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('falls back to cancelled for unknown status', () => {
    render(<StatusCell status="unknown" />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });
});
