import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRowPath = resolve(__dirname, '../components/RepoRow.tsx');
const repoRowContent = readFileSync(repoRowPath, 'utf-8');

describe('RepoRow.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(repoRowContent).not.toContain('var(--');
  });

  it('should import TableRow from @mui/material', () => {
    expect(repoRowContent).toContain('TableRow');
  });

  it('should import TableCell from @mui/material', () => {
    expect(repoRowContent).toContain('TableCell');
  });

  it('should not contain className="repo-row', () => {
    expect(repoRowContent).not.toContain('className="repo-row');
  });

  it('should not contain className="hot-zone', () => {
    expect(repoRowContent).not.toContain('className="hot-zone');
  });
});
