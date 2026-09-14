import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/InteractivePath.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('InteractivePath', () => {
  it('should not contain className="interactive-path"', () => {
    expect(componentContent).not.toContain('className="interactive-path"');
  });

  it('should not contain any className= anywhere in source', () => {
    expect(componentContent).not.toContain('className=');
  });

  it('should not contain className in source at all', () => {
    expect(componentContent).not.toContain('className');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });

  it('should import Button from @mui/material', () => {
    expect(componentContent).toMatch(/import.*Button.*from.*@mui\/material/);
  });

  it('should import Tooltip from @mui/material', () => {
    expect(componentContent).toMatch(/import.*Tooltip.*from.*@mui\/material/);
  });
});
