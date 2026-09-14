import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// @ts-expect-error - importing source for static analysis
const source = readFileSync(join(__dirname, '..', 'components', 'SetupWizard.tsx'), 'utf-8');

describe('SetupWizard MUI migration', () => {
  it('should not contain className in source', () => {
    expect(source).not.toContain('className');
  });

  it('should not contain var(-- in source', () => {
    expect(source).not.toContain('var(--');
  });

  it('should not contain modal-overlay in source', () => {
    expect(source).not.toContain('modal-overlay');
  });

  it('should not contain modal-title in source', () => {
    expect(source).not.toContain('modal-title');
  });

  it('should not contain form-row in source', () => {
    expect(source).not.toContain('form-row');
  });

  it('should not contain form-label in source', () => {
    expect(source).not.toContain('form-label');
  });

  it('should not contain form-actions in source', () => {
    expect(source).not.toContain('form-actions');
  });

  it('should not contain flex-row in source', () => {
    expect(source).not.toContain('flex-row');
  });

  it('should not contain "btn btn-primary" in source', () => {
    expect(source).not.toContain('btn btn-primary');
  });

  it('should not contain text-secondary in source', () => {
    expect(source).not.toContain('text-secondary');
  });

  it('should import from @mui/material', () => {
    expect(source).toContain('@mui/material');
  });
});