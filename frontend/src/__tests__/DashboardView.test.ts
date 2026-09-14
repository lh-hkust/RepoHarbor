import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @ts-expect-error - importing source for static analysis
const source = readFileSync(join(__dirname, '..', 'components', 'DashboardView.tsx'), 'utf-8');

describe('DashboardView MUI migration', () => {
  it('should not contain className= in source', () => {
    expect(source).not.toContain('className=');
  });

  it('should not contain className at all in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain loading-spinner in source', () => {
    expect(source).not.toContain('loading-spinner');
  });

  it('should not contain error-state in source', () => {
    expect(source).not.toContain('error-state');
  });

  it('should not contain dashboard-view in source', () => {
    expect(source).not.toContain('dashboard-view');
  });

  it('should not contain status-card in source', () => {
    expect(source).not.toContain('status-card');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });
});