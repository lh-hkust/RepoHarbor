import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/InteractiveUrl.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('InteractiveUrl', () => {
  it('should not contain className="interactive-url"', () => {
    expect(componentContent).not.toContain('className="interactive-url"');
  });

  it('should not contain any className= anywhere in source', () => {
    expect(componentContent).not.toContain('className=');
  });

  it('should import from @mui/material', () => {
    expect(componentContent).toContain('@mui/material');
  });

  it('should import Link from @mui/material', () => {
    expect(componentContent).toMatch(/import.*Link.*from.*@mui\/material/);
  });

  it('should import Tooltip from @mui/material', () => {
    expect(componentContent).toMatch(/import.*Tooltip.*from.*@mui\/material/);
  });
});
