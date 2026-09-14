import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/Toast.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('Toast.tsx', () => {
  it('should not contain className= in source', () => {
    expect(componentContent).not.toContain('className=');
  });

  it('should not contain className in source at all', () => {
    expect(componentContent).not.toContain('className');
  });

  it('should not contain toast CSS class in source', () => {
    expect(componentContent).not.toContain('toast');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });

  it('should not contain useEffect in source', () => {
    expect(componentContent).not.toContain('useEffect');
  });

  it('should not contain setTimeout in source', () => {
    expect(componentContent).not.toContain('setTimeout');
  });
});
