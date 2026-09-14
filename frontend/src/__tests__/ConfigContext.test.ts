import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const configPath = resolve(__dirname, '../context/ConfigContext.tsx');
const configContent = readFileSync(configPath, 'utf-8');

describe('ConfigContext.tsx', () => {
  it('should not use document.documentElement.setAttribute for data-theme', () => {
    expect(configContent).not.toContain(
      "document.documentElement.setAttribute('data-theme'"
    );
  });

  it('should not use document.documentElement.setAttribute for data-font-size', () => {
    expect(configContent).not.toContain(
      "document.documentElement.setAttribute('data-font-size'"
    );
  });

  it('should import useColorMode from ColorModeContext', () => {
    expect(configContent).toContain(
      "import { useColorMode } from './ColorModeContext'"
    );
  });
});
