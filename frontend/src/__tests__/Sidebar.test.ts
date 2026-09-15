import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const sidebarPath = resolve(__dirname, '../components/Sidebar.tsx');
const sidebarContent = readFileSync(sidebarPath, 'utf-8');

describe('Sidebar.tsx', () => {
  it('should not use document.documentElement.getAttribute for data-theme', () => {
    expect(sidebarContent).not.toContain(
      "document.documentElement.getAttribute('data-theme')"
    );
  });

  it('should not use document.documentElement.setAttribute for data-theme', () => {
    expect(sidebarContent).not.toContain(
      "document.documentElement.setAttribute('data-theme'"
    );
  });

  it('should import useColorMode from ColorModeContext', () => {
    expect(sidebarContent).toContain(
      "import { useColorMode } from '../context/ColorModeContext'"
    );
  });

  it('should not contain any var(-- CSS variable references', () => {
    expect(sidebarContent).not.toContain('var(--');
  });

  it('should import Drawer from @mui/material', () => {
    expect(sidebarContent).toContain('Drawer');
  });

  it('should import ListItem from @mui/material', () => {
    expect(sidebarContent).toContain('ListItem');
  });
});
