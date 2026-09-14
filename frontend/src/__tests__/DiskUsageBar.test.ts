import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/DiskUsageBar.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('DiskUsageBar.tsx', () => {
  it('should not contain className= in source', () => {
    expect(componentContent).not.toContain('className=');
  });

  it('should not contain className in source at all', () => {
    expect(componentContent).not.toContain('className');
  });

  it('should not contain #ef4444 in source', () => {
    expect(componentContent).not.toContain('#ef4444');
  });

  it('should not contain #3b82f6 in source', () => {
    expect(componentContent).not.toContain('#3b82f6');
  });

  it('should not contain text-red-600 in source', () => {
    expect(componentContent).not.toContain('text-red-600');
  });

  it('should not contain text-gray-600 in source', () => {
    expect(componentContent).not.toContain('text-gray-600');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });
});
