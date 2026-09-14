import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoTablePath = resolve(__dirname, '../components/RepoTable.tsx');
const repoTableContent = readFileSync(repoTablePath, 'utf-8');

describe('RepoTable.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(repoTableContent).not.toContain('var(--');
  });

  it('should import TableContainer from @mui/material', () => {
    expect(repoTableContent).toContain('TableContainer');
  });

  it('should import TableHead from @mui/material', () => {
    expect(repoTableContent).toContain('TableHead');
  });

  it('should import TableSortLabel from @mui/material', () => {
    expect(repoTableContent).toContain('TableSortLabel');
  });

  it('should not contain className="repo-table', () => {
    expect(repoTableContent).not.toContain('className="repo-table');
  });
});
