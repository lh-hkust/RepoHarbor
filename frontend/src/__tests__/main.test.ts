import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const mainPath = resolve(__dirname, '../main.tsx');
const mainContent = readFileSync(mainPath, 'utf-8');

describe('main.tsx', () => {
  it('should import AppThemeProvider from ./components/AppThemeProvider', () => {
    expect(mainContent).toContain(
      "import { AppThemeProvider } from './components/AppThemeProvider'"
    );
  });

  it('should import EmotionCacheProvider from ./context/EmotionCacheProvider', () => {
    expect(mainContent).toContain(
      "import { EmotionCacheProvider } from './context/EmotionCacheProvider'"
    );
  });

  it('should still import theme.css', () => {
    expect(mainContent).toContain("import './styles/theme.css'");
  });

  it('should wrap AppThemeProvider inside EmotionCacheProvider in JSX', () => {
    const emotionIdx = mainContent.indexOf('<EmotionCacheProvider>');
    const appThemeIdx = mainContent.indexOf('<AppThemeProvider>');
    expect(emotionIdx).toBeGreaterThan(-1);
    expect(appThemeIdx).toBeGreaterThan(-1);
    expect(emotionIdx).toBeLessThan(appThemeIdx);
  });

  it('should wrap HashRouter inside AppThemeProvider', () => {
    const appThemeIdx = mainContent.indexOf('<AppThemeProvider>');
    const hashRouterIdx = mainContent.indexOf('<HashRouter>');
    expect(appThemeIdx).toBeGreaterThan(-1);
    expect(hashRouterIdx).toBeGreaterThan(-1);
    expect(appThemeIdx).toBeLessThan(hashRouterIdx);
  });
});
