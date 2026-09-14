import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/StatusPopover.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('StatusPopover migration tests', () => {
  it('should not contain className= in source', () => {
    expect(componentContent).not.toContain('className=');
  });

  it('should not contain className at all in source', () => {
    expect(componentContent).not.toContain('className');
  });

  it('should not contain var(--danger) in source', () => {
    expect(componentContent).not.toContain('var(--danger)');
  });

  it('should not contain any var(-- in source', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should not contain popover CSS class in source', () => {
    expect(componentContent).not.toContain('className="popover');
    expect(componentContent).not.toContain("'popover'");
  });

  it('should not contain useLayoutEffect in source', () => {
    expect(componentContent).not.toContain('useLayoutEffect');
  });

  it('should not contain popoverRef in source', () => {
    expect(componentContent).not.toContain('popoverRef');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });
});