import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @ts-expect-error - importing source for static analysis
const source = readFileSync(join(__dirname, '..', 'components', 'StorageStatsView.tsx'), 'utf-8');

describe('StorageStatsView MUI migration', () => {
  it('should not contain className= in source', () => {
    expect(source).not.toContain('className=');
  });

  it('should not contain className at all in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain var(-- in source', () => {
    expect(source).not.toContain('var(--');
  });

  it('should not contain storage-stats-view in source', () => {
    expect(source).not.toContain('storage-stats-view');
  });

  it('should not contain settings-tab in source', () => {
    expect(source).not.toContain('settings-tab');
  });

  it('should not contain ss-skeleton in source', () => {
    expect(source).not.toContain('ss-skeleton');
  });

  it('should not contain ss-dock-card in source', () => {
    expect(source).not.toContain('ss-dock-card');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });

  it('should not contain var(--danger) in source', () => {
    expect(source).not.toContain('var(--danger)');
  });

  it('should not contain var(--accent) in source', () => {
    expect(source).not.toContain('var(--accent)');
  });
});