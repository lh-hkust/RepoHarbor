import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Card } from '@mui/material';
import { renderWithTheme } from '../test-utils';
import { computedColorOf, declaredValue, descendantFontSizesFor, gridTracksByBreakpoint, hoverDeclarationsFor, theme } from '../test-style';
import { StatCard, StatCardGrid } from '../components/shared/StatCard';
import { SectionHeader } from '../components/shared/SectionHeader';
import { LegendDot } from '../components/shared/LegendDot';
import StorageIcon from '@mui/icons-material/StorageOutlined';

// jsdom 31's rewritten CSS engine serializes a zero-length min track as
// `0px` instead of `0`, so the CSSOM value read back from the stylesheet
// rule is `minmax(0px, 1fr)` while the component still declares
// `minmax(0, 1fr)`.
const EQUAL_TRACK = 'minmax(0px, 1fr)';

// T20 / VI-19/20: StatCard is the single top-stat paradigm shared by
// Dashboard and the storage stats page. These assertions pin its anatomy
// (minHeight 92, 20px icon, h3 value with tabular-nums, optional
// CardActionArea) so the two pages cannot drift apart again.
describe('StatCard renders the unified stat-card paradigm (VI-19/20)', () => {
  it('renders label, value and a 20px icon at minHeight 92 with tabular-nums value', () => {
    const { container } = renderWithTheme(
      <StatCard icon={<StorageIcon />} label="Total Size" value="1.5 GB" />,
    );
    expect(screen.getByText('Total Size')).toBeTruthy();
    const value = screen.getByText('1.5 GB');
    expect(value.className).toContain('MuiTypography-h3');
    // minHeight + numeric font feature applied via the sx class cascade.
    const card = container.querySelector('.MuiCard-root') as HTMLElement;
    expect(card).toBeTruthy();
    expect(window.getComputedStyle(card).minHeight).toBe('92px');
    // VI-20: tabular-nums so digit columns do not jitter.
    expect(window.getComputedStyle(value).fontVariantNumeric).toBe('tabular-nums');
    // VI-19: the icon is 20px whatever size the icon component defaults to.
    // The card declares it with a descendant rule that outranks the icon's
    // own default by specificity in browsers.
    const icon = container.querySelector('.MuiCard-root .MuiSvgIcon-root') as SVGSVGElement;
    expect(descendantFontSizesFor(icon.parentElement as Element, '.MuiSvgIcon-root')).toEqual(['20px']);
    // No CardActionArea unless a click handler is supplied (V1 hover parity).
    expect(container.querySelector('.MuiCardActionArea-root')).toBeNull();
  });

  it('wraps content in CardActionArea when onClick is provided', async () => {
    const onClick = vi.fn();
    const { container } = renderWithTheme(
      <StatCard icon={<StorageIcon />} label="Failed" value={3} color="error.main" onClick={onClick} />,
    );
    const area = container.querySelector('.MuiCardActionArea-root');
    expect(area).toBeTruthy();
    await userEvent.click(screen.getByText('Failed'));
    expect(onClick).toHaveBeenCalled();
  });

  it('renders the optional label tooltip affordance in text.secondary (VI-13)', () => {
    const { container } = renderWithTheme(
      <StatCard icon={<StorageIcon />} label="Cache Size" value="2.0 GB" labelTooltip="temporary clones" />,
    );
    const infoIcon = container.querySelector('svg[data-testid="InfoOutlinedIcon"]') as SVGElement;
    expect(infoIcon).toBeTruthy();
    // UF-29 family rule for real affordances: the theme's secondary text
    // colour, never the disabled colour.
    expect(window.getComputedStyle(infoIcon).color).toBe(computedColorOf(theme.palette.text.secondary));
  });

  it('declares no hover of its own, so the shared MuiCard hover applies unchanged', () => {
    const { container } = renderWithTheme(
      <>
        <Card data-testid="plain-card" />
        <StatCard icon={<StorageIcon />} label="Cache Size" value="2.0 GB" />
      </>,
    );
    const plainCard = container.querySelector('[data-testid="plain-card"]') as HTMLElement;
    const statCard = container.querySelector('.MuiCard-root:not([data-testid="plain-card"])') as HTMLElement;
    // jsdom does not evaluate :hover, so the hover is read from the stylesheet
    // rules attached to each card.
    const plainCardHover = hoverDeclarationsFor(plainCard);
    expect(plainCardHover).toHaveLength(1);
    expect(plainCardHover[0]).toContain('background-color');
    expect(hoverDeclarationsFor(statCard)).toEqual(plainCardHover);
  });
});

// VI-19: cards sit on a fixed-column grid instead of a wrapping flex row, so
// every card in a row — and across rows — has the same width and height.
describe('StatCardGrid fixes the column count per breakpoint', () => {
  it('defaults to 1 / 2 / 3 columns up to lg and 6 from xl, one row height for every row', () => {
    const { container } = renderWithTheme(
      <StatCardGrid>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <StatCard key={i} icon={<StorageIcon />} label={`Card ${i}`} value={i} />
        ))}
      </StatCardGrid>,
    );
    const grid = container.firstElementChild as HTMLElement;
    // [min-width px, grid-template-columns]; 600 / 900 / 1536 are the theme's
    // sm / md / xl breakpoints. 1 / 2 / 3 / 6 all divide six cards, so no
    // breakpoint leaves a short trailing row of wider cards.
    expect(gridTracksByBreakpoint(grid)).toEqual([
      [0, `repeat(1, ${EQUAL_TRACK})`],
      [600, `repeat(2, ${EQUAL_TRACK})`],
      [900, `repeat(3, ${EQUAL_TRACK})`],
      [1536, `repeat(6, ${EQUAL_TRACK})`],
    ]);
    expect(declaredValue(grid, 'grid-auto-rows')).toBe('1fr');
    expect(Array.from(grid.children).filter((child) => child.classList.contains('MuiCard-root'))).toHaveLength(6);
  });

  it('accepts column counts chosen for a different number of cards', () => {
    const { container } = renderWithTheme(
      <StatCardGrid columns={{ xs: 1, sm: 2, md: 4 }}>
        {[0, 1, 2, 3].map((i) => (
          <StatCard key={i} icon={<StorageIcon />} label={`Card ${i}`} value={i} />
        ))}
      </StatCardGrid>,
    );
    const grid = container.firstElementChild as HTMLElement;
    expect(gridTracksByBreakpoint(grid)).toEqual([
      [0, `repeat(1, ${EQUAL_TRACK})`],
      [600, `repeat(2, ${EQUAL_TRACK})`],
      [900, `repeat(4, ${EQUAL_TRACK})`],
    ]);
    expect(declaredValue(grid, 'grid-auto-rows')).toBe('1fr');
  });
});

describe('SectionHeader renders the unified block-heading token (VI-21)', () => {
  it('renders an h2 with the title and keeps trailing action content', () => {
    renderWithTheme(
      <SectionHeader title="Key Stats" action={<button type="button">View all</button>} />,
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Key Stats' });
    expect(heading).toBeTruthy();
    expect(screen.getByText('View all')).toBeTruthy();
  });
});

describe('LegendDot renders the 8px shared series dot (VI-26)', () => {
  it('renders an 8px round dot filled with the given colour', () => {
    const { container } = renderWithTheme(<LegendDot color="#0d9488" />);
    const dot = container.querySelector('span');
    expect(dot).toBeTruthy();
    const style = window.getComputedStyle(dot as HTMLElement);
    expect(style.width).toBe('8px');
    expect(style.height).toBe('8px');
    expect(style.borderRadius).toBe('50%');
    // VI-24/26: the dot carries the exact series colour it was given.
    expect(style.backgroundColor).toBe('rgb(13, 148, 136)');
  });
});
