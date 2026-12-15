import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../../test-utils';
import { hoverDeclarationsFor } from '../../test-style';
import { Card } from '@mui/material';
import { StorageChartCard } from '../../components/storage/StorageChartCard';

describe('StorageChartCard', () => {
  it('renders the heading as a section header with the action on the right and the body below', () => {
    renderWithTheme(
      <StorageChartCard heading="Disk usage" titleAction={<button type="button">legend</button>} caption="one line">
        <div data-testid="body">body</div>
      </StorageChartCard>,
    );
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading.textContent).toBe('Disk usage');
    expect(heading.className).toContain('MuiTypography-h2');
    expect(screen.getByRole('button', { name: 'legend' })).toBeTruthy();
    expect(screen.getByText('one line')).toBeTruthy();
    expect(screen.getByTestId('body')).toBeTruthy();
  });

  it('stretches to the row height and keeps the plain card hover of the theme', () => {
    renderWithTheme(<StorageChartCard heading="t" data-testid="card">body</StorageChartCard>);
    const card = screen.getByTestId('card');
    expect(window.getComputedStyle(card).height).toBe('100%');
    expect(window.getComputedStyle(card).display).toBe('flex');
    expect(screen.queryByText('one line')).toBeNull();

    const reference = renderWithTheme(<Card />);
    const plainCardHover = hoverDeclarationsFor(reference.container.querySelector('.MuiCard-root') as HTMLElement);
    expect(hoverDeclarationsFor(card)).toEqual(plainCardHover);
  });
});
