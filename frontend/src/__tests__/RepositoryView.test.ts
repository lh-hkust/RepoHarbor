import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, '..', 'components', 'RepositoryView.tsx'), 'utf-8');

describe('RepositoryView MUI migration', () => {
  it('should not contain className= in source', () => {
    expect(source).not.toContain('className=');
  });

  it('should not contain className at all in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain var(-- in source', () => {
    expect(source).not.toContain('var(--');
  });

  it('should not contain drawer-backdrop in source', () => {
    expect(source).not.toContain('drawer-backdrop');
  });

  it('should not contain drawer-overlay in source', () => {
    expect(source).not.toContain('drawer-overlay');
  });

  it('should not contain sync-item-card in source', () => {
    expect(source).not.toContain('sync-item-card');
  });

  it('should not contain modal-overlay in source', () => {
    expect(source).not.toContain('modal-overlay');
  });

  it('should not contain btn btn-sm in source', () => {
    expect(source).not.toContain('btn btn-sm');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });

  it('should not contain var(--space- in source', () => {
    expect(source).not.toContain('var(--space-');
  });
});