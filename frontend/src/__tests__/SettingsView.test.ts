import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @ts-expect-error - importing source for static analysis
const source = readFileSync(join(__dirname, '..', 'components', 'SettingsView.tsx'), 'utf-8');

describe('SettingsView MUI migration', () => {
  it('should not contain className in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain var(-- in source', () => {
    expect(source).not.toContain('var(--');
  });

  it('should not contain toggle-switch in source', () => {
    expect(source).not.toContain('toggle-switch');
  });

  it('should not contain toggle-slider in source', () => {
    expect(source).not.toContain('toggle-slider');
  });

  it('should not contain form-row in source', () => {
    expect(source).not.toContain('form-row');
  });

  it('should not contain form-label in source', () => {
    expect(source).not.toContain('form-label');
  });

  it('should not contain form-hint in source', () => {
    expect(source).not.toContain('form-hint');
  });

  it('should not contain form-actions in source', () => {
    expect(source).not.toContain('form-actions');
  });

  it('should not contain dock-row in source', () => {
    expect(source).not.toContain('dock-row');
  });

  it('should not contain settings-tab in source', () => {
    expect(source).not.toContain('settings-tab');
  });

  it('should not contain empty-state in source', () => {
    expect(source).not.toContain('empty-state');
  });

  it('should not contain "btn btn-sm" in source', () => {
    expect(source).not.toContain('btn btn-sm');
  });

  it('should not contain "btn btn-primary" in source', () => {
    expect(source).not.toContain('btn btn-primary');
  });

  it('should not contain "btn btn-danger" in source', () => {
    expect(source).not.toContain('btn btn-danger');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });
});