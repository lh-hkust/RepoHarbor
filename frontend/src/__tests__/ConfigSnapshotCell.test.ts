import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/ConfigSnapshotCell.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('ConfigSnapshotCell.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should import Typography from @mui/material', () => {
    expect(componentContent).toContain('Typography');
    expect(componentContent).toContain('@mui/material');
  });

  it('should not contain className="text-tertiary"', () => {
    expect(componentContent).not.toContain('className="text-tertiary"');
  });

  it('should not contain className="text-xs', () => {
    expect(componentContent).not.toContain('className="text-xs');
  });
});
