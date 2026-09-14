import { describe, it, expect } from 'vitest';
// @ts-expect-error - Node.js module available in vitest runtime
import { readFileSync } from 'node:fs';
// @ts-expect-error - Node.js module available in vitest runtime
import { resolve, dirname } from 'node:path';
// @ts-expect-error - Node.js module available in vitest runtime
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const componentPath = resolve(__dirname, '../components/DockEditPreviewModal.tsx');
const componentContent = readFileSync(componentPath, 'utf-8');

describe('DockEditPreviewModal.tsx', () => {
  it('should not contain any var(-- CSS variable references', () => {
    expect(componentContent).not.toContain('var(--');
  });

  it('should import Dialog from @mui/material', () => {
    expect(componentContent).toContain('Dialog');
    expect(componentContent).toContain('@mui/material');
  });

  it('should not contain className="modal-overlay"', () => {
    expect(componentContent).not.toContain('className="modal-overlay"');
  });

  it('should not contain className="modal"', () => {
    expect(componentContent).not.toContain('className="modal"');
  });

  it('should not contain className="btn', () => {
    expect(componentContent).not.toContain('className="btn');
  });

  it('should not contain className="task-table"', () => {
    expect(componentContent).not.toContain('className="task-table"');
  });
});
