/**
 * Canonical status -> semantic color mapping (audit VI-12).
 *
 * Single source of truth for how a sync/task status is tinted across the app.
 * Mapping rules:
 *   - success / synced            -> success  (green)
 *   - failed / error / interrupted-> error    (red; red is reserved for
 *                                    failures/errors and destructive actions)
 *   - running / syncing           -> info     (blue, incl. composite
 *                                    in-progress states such as retrying)
 *   - pending / queued            -> warning  (orange)
 *   - awaiting_confirmation /
 *     partial                     -> warning  (orange; open decision points
 *                                    and intentionally-diverged outcomes are
 *                                    "needs attention" states, T9)
 *   - paused / cancelled / idle / unknown -> default (neutral gray)
 *   - not_synced (repo aggregated)       -> default (neutral gray)
 *
 * Consumers: StatusDot (wrapper), StatusCell, StatusPopover,
 * DashboardView recent-task dots, Sidebar running-task badge,
 * useSyncItemStateBadge chips, SyncResultBadge file-stat chips (family level).
 * Do not introduce per-component status colors; extend this table instead.
 */

export type StatusSemanticColor = 'success' | 'info' | 'warning' | 'error' | 'default';

const STATUS_SEMANTIC_COLOR: Record<string, StatusSemanticColor> = {
  success: 'success',
  synced: 'success',
  failed: 'error',
  error: 'error',
  interrupted: 'error',
  running: 'info',
  syncing: 'info',
  pending: 'warning',
  queued: 'warning',
  awaiting_confirmation: 'warning',
  partial: 'warning',
  paused: 'default',
  cancelled: 'default',
  idle: 'default',
  unknown: 'default',
  // T17 (VI-31): explicit repository aggregated-status key so the drawer
  // chip maps to a documented default rather than falling through the
  // unknown-status fallback.
  not_synced: 'default',
};

/** Resolve the semantic color for a raw backend status string. */
export function statusSemanticColor(status: string | null | undefined): StatusSemanticColor {
  return STATUS_SEMANTIC_COLOR[status ?? ''] ?? 'default';
}

/**
 * Palette path (e.g. 'success.main') usable as an sx bgcolor/color value.
 * Neutral states fall back to text.secondary so the dot stays readable
 * (>= 3:1 contrast on both themes, VI-13).
 */
export function statusColorPath(status: string | null | undefined): string {
  const color = statusSemanticColor(status);
  return color === 'default' ? 'text.secondary' : `${color}.main`;
}
