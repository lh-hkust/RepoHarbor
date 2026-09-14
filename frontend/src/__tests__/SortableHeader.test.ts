import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/SortableHeader.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('SortableHeader.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should import TableSortLabel from @mui/material', () => {
    expect(componentContent).toContain('TableSortLabel');
  });

  it('should not contain ArrowUp component', () => {
    expect(componentContent).not.toContain('ArrowUp');
  });

  it('should not contain className="sort-header', () => {
    expect(componentContent).not.toContain('className="sort-header');
  });
});
