import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const appPath = resolve(__dirname, '../App.tsx');
const appContent = readFileSync(appPath, 'utf-8');

describe('App.tsx', () => {
  it('should not import TooltipProvider from @radix-ui/react-tooltip', () => {
    expect(appContent).not.toContain(
      "import { TooltipProvider } from '@radix-ui/react-tooltip'"
    );
  });

  it('should not use <TooltipProvider in JSX', () => {
    expect(appContent).not.toContain('<TooltipProvider');
  });
});
