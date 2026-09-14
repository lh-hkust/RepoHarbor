import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @ts-expect-error - importing source for static analysis
const source = readFileSync(join(__dirname, '..', 'components', 'TaskHistoryView.tsx'), 'utf-8');

describe('TaskHistoryView MUI migration', () => {
  it('should not contain className in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain var(-- in source', () => {
    expect(source).not.toContain('var(--');
  });

  it('should not contain task-table in source', () => {
    expect(source).not.toContain('task-table');
  });

  it('should not contain flex-row in source', () => {
    expect(source).not.toContain('flex-row');
  });

  it('should not contain error-banner in source', () => {
    expect(source).not.toContain('error-banner');
  });

  it('should not contain ss-skeleton in source', () => {
    expect(source).not.toContain('ss-skeleton');
  });

  it('should not contain empty-state in source', () => {
    expect(source).not.toContain('empty-state');
  });

  it('should not contain btn btn-sm in source', () => {
    expect(source).not.toContain('btn btn-sm');
  });

  it('should not contain text-xs in source', () => {
    expect(source).not.toContain('text-xs');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });
});