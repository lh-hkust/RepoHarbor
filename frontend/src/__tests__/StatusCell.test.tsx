import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

function mockMatchMedia(prefersLight: boolean = false) {
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('light') ? prefersLight : !prefersLight,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('matchMedia', matchMediaMock);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  mockMatchMedia(false);
});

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
    renderWithTheme(<StatusCell status="success" />);
    expect(screen.getByText('Success')).toBeInTheDocument();
  });

  it('renders pending status', () => {
    renderWithTheme(<StatusCell status="pending" />);
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('falls back to cancelled for unknown status', () => {
    renderWithTheme(<StatusCell status="unknown" />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });
});
