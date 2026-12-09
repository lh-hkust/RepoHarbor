import { describe, it, expect } from 'vitest';
import { getComputedStyle } from './helpers/jsdomStyle';

import { StatusDot } from '../components/StatusDot';
import { renderWithTheme } from '../test-utils';

// VI-12: every status dot must consume the canonical status -> semantic
// color mapping. These assertions pin the rendered palette value per status
// (dark theme from test-utils) so a future per-component override fails here.
describe('StatusDot colors follow the canonical mapping (VI-12)', () => {
  it.each([
    ['success', 'rgb(76, 183, 130)'],    // success.main
    ['synced', 'rgb(76, 183, 130)'],     // success.main
    ['running', 'rgb(2, 136, 209)'],     // info.main (not primary, not warning)
    ['syncing', 'rgb(2, 136, 209)'],     // info.main
    ['failed', 'rgb(229, 72, 77)'],      // error.main
    ['interrupted', 'rgb(229, 72, 77)'], // error.main (VI-12: interrupted=error)
    ['pending', 'rgb(245, 166, 35)'],    // warning.main
    ['queued', 'rgb(245, 166, 35)'],     // warning.main
    ['cancelled', 'rgb(155, 155, 155)'], // text.secondary (neutral)
    ['idle', 'rgb(155, 155, 155)'],      // text.secondary
    [null, 'rgb(155, 155, 155)'],        // text.secondary fallback
    ['nonsense', 'rgb(155, 155, 155)'],  // text.secondary fallback
  ])('renders status %s as %s', (status, expectedColor) => {
    const { container } = renderWithTheme(<StatusDot status={status} />);
    const dot = container.querySelector('span');
    expect(dot).toBeTruthy();
    expect(getComputedStyle(dot as HTMLElement).backgroundColor).toBe(expectedColor);
  });
});
