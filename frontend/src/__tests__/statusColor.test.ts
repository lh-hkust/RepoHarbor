import { describe, it, expect } from 'vitest';
import { statusSemanticColor, statusColorPath } from '../theme/statusColor';

describe('statusSemanticColor (VI-12 canonical mapping)', () => {
  it('maps success family to success', () => {
    expect(statusSemanticColor('success')).toBe('success');
    expect(statusSemanticColor('synced')).toBe('success');
  });

  it('maps failed/error/interrupted to error', () => {
    expect(statusSemanticColor('failed')).toBe('error');
    expect(statusSemanticColor('error')).toBe('error');
    // interrupted previously rendered gray in task history but red on the
    // dashboard; the canonical mapping settles on error (red) everywhere.
    expect(statusSemanticColor('interrupted')).toBe('error');
  });

  it('maps running/syncing to info (blue)', () => {
    expect(statusSemanticColor('running')).toBe('info');
    expect(statusSemanticColor('syncing')).toBe('info');
  });

  it('maps pending/queued to warning', () => {
    expect(statusSemanticColor('pending')).toBe('warning');
    expect(statusSemanticColor('queued')).toBe('warning');
  });

  // T9: open conflict decision points and intentionally-diverged outcomes
  // are "needs attention" states (warning orange), not success/neutral.
  it('maps awaiting_confirmation/partial to warning (T9 conflict states)', () => {
    expect(statusSemanticColor('awaiting_confirmation')).toBe('warning');
    expect(statusSemanticColor('partial')).toBe('warning');
    expect(statusColorPath('awaiting_confirmation')).toBe('warning.main');
    expect(statusColorPath('partial')).toBe('warning.main');
  });

  it('maps paused/cancelled/idle/unknown to default', () => {
    expect(statusSemanticColor('paused')).toBe('default');
    expect(statusSemanticColor('cancelled')).toBe('default');
    expect(statusSemanticColor('idle')).toBe('default');
    expect(statusSemanticColor('unknown')).toBe('default');
  });

  it('falls back to default for null/undefined/unknown strings', () => {
    expect(statusSemanticColor(null)).toBe('default');
    expect(statusSemanticColor(undefined)).toBe('default');
    expect(statusSemanticColor('nonsense-status')).toBe('default');
  });

  // T17 (VI-31): repository aggregated_status not_synced has an explicit
  // default entry so the drawer chip maps through a documented row.
  it('maps the repository aggregated not_synced status to default explicitly (T17)', () => {
    expect(statusSemanticColor('not_synced')).toBe('default');
    expect(statusColorPath('not_synced')).toBe('text.secondary');
  });
});

describe('statusColorPath (VI-12 palette paths)', () => {
  it('resolves semantic colors to palette main paths', () => {
    expect(statusColorPath('success')).toBe('success.main');
    expect(statusColorPath('running')).toBe('info.main');
    expect(statusColorPath('failed')).toBe('error.main');
    expect(statusColorPath('pending')).toBe('warning.main');
  });

  it('resolves neutral states to text.secondary (readable idle dot, VI-13)', () => {
    expect(statusColorPath('cancelled')).toBe('text.secondary');
    expect(statusColorPath('idle')).toBe('text.secondary');
    expect(statusColorPath(null)).toBe('text.secondary');
  });
});
