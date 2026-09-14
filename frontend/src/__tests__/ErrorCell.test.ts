import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/ErrorCell.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('ErrorCell.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should not import from @radix-ui', () => {
    expect(componentContent).not.toContain('@radix-ui');
  });

  it('should import Tooltip from @mui/material', () => {
    expect(componentContent).toContain('Tooltip');
    expect(componentContent).toContain('@mui/material');
  });

  it('should import Dialog from @mui/material', () => {
    expect(componentContent).toContain('Dialog');
  });

  it('should not contain className="badge', () => {
    expect(componentContent).not.toContain('className="badge');
  });

  it('should not contain className="error-cell', () => {
    expect(componentContent).not.toContain('className="error-cell');
  });

  it('should not contain className="modal', () => {
    expect(componentContent).not.toContain('className="modal');
  });
});
