import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/FileChangesCell.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('FileChangesCell.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should import Box from @mui/material', () => {
    expect(componentContent).toContain('Box');
  });

  it('should import Typography from @mui/material', () => {
    expect(componentContent).toContain('Typography');
  });

  it('should not contain className="task-stat', () => {
    expect(componentContent).not.toContain('className="task-stat');
  });
});
