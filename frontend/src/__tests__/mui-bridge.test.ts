import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cssPath = resolve(__dirname, '../styles/mui-bridge.css');
const cssContent = readFileSync(cssPath, 'utf-8');

describe('mui-bridge.css', () => {
  it('should be non-empty', () => {
    expect(cssContent.length).toBeGreaterThan(0);
  });

  it('should contain :root and [data-theme="dark"] selector', () => {
    expect(cssContent).toContain(':root');
    expect(cssContent).toContain('[data-theme="dark"]');
  });

  it('should contain [data-theme="light"] selector', () => {
    expect(cssContent).toContain('[data-theme="light"]');
  });

  it('should define --canvas variable in dark mode', () => {
    expect(cssContent).toContain('--canvas: #1a1a1a');
  });

  it('should define --surface-1 variable in dark mode', () => {
    expect(cssContent).toContain('--surface-1: #242424');
  });

  it('should define --text-primary variable in dark mode', () => {
    expect(cssContent).toContain('--text-primary: rgba(255, 255, 255, 0.87)');
  });

  it('should define --text-secondary variable in dark mode', () => {
    expect(cssContent).toContain('--text-secondary: rgba(255, 255, 255, 0.6)');
  });

  it('should define --border variable', () => {
    expect(cssContent).toContain('--border:');
  });

  it('should define --accent variable', () => {
    expect(cssContent).toContain('--accent: #1976d2');
  });

  it('should define --success, --danger, --warning variables', () => {
    expect(cssContent).toContain('--success:');
    expect(cssContent).toContain('--danger:');
    expect(cssContent).toContain('--warning:');
  });

  it('should define --radius-sm and --radius-md variables', () => {
    expect(cssContent).toContain('--radius-sm: 6px');
    expect(cssContent).toContain('--radius-md: 6px');
  });

  it('should define spacing variables consistent with MUI spacing(1)=4px', () => {
    expect(cssContent).toContain('--space-1: 4px');
    expect(cssContent).toContain('--space-2: 8px');
    expect(cssContent).toContain('--space-4: 16px');
  });

  it('should define font-size variables', () => {
    expect(cssContent).toContain('--font-size-xs:');
    expect(cssContent).toContain('--font-size-sm:');
    expect(cssContent).toContain('--font-size-base:');
  });

  it('should define chart-color variables (1-8)', () => {
    expect(cssContent).toContain('--chart-color-1:');
    expect(cssContent).toContain('--chart-color-2:');
    expect(cssContent).toContain('--chart-color-3:');
    expect(cssContent).toContain('--chart-color-4:');
    expect(cssContent).toContain('--chart-color-5:');
    expect(cssContent).toContain('--chart-color-6:');
    expect(cssContent).toContain('--chart-color-7:');
    expect(cssContent).toContain('--chart-color-8:');
  });

  it('should define light mode --canvas', () => {
    expect(cssContent).toContain('--canvas: #f5f5f5');
  });

  it('should define light mode --surface-1', () => {
    expect(cssContent).toContain('--surface-1: #ffffff');
  });

  it('should define light mode --text-primary', () => {
    expect(cssContent).toContain('--text-primary: rgba(0, 0, 0, 0.87)');
  });

  it('should define light mode --accent', () => {
    expect(cssContent).toContain('--accent: #1976d2');
  });

  it('should contain TODO comment for migration cleanup', () => {
    expect(cssContent).toContain('TODO');
    expect(cssContent).toContain('迁移完成');
  });
});
