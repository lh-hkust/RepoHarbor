import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/RepoToolbar.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('RepoToolbar.tsx', () => {
  it('should not contain className="repo-toolbar"', () => {
    expect(componentContent).not.toContain('className="repo-toolbar"');
  });

  it('should not contain className="search-bar"', () => {
    expect(componentContent).not.toContain('className="search-bar"');
  });

  it('should not contain className="search-input"', () => {
    expect(componentContent).not.toContain('className="search-input"');
  });

  it('should not contain className="btn"', () => {
    expect(componentContent).not.toContain('className="btn"');
  });

  it('should not contain className="select"', () => {
    expect(componentContent).not.toContain('className="select"');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });
});
