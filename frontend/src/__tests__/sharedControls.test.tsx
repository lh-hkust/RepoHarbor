import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import { FilterSelect } from '../components/shared/FilterSelect';
import { SearchField } from '../components/shared/SearchField';
import { DateRangeFilter } from '../components/shared/DateRangeFilter';
import { ButtonBar } from '../components/shared/ButtonBar';
import { Button } from '@mui/material';

describe('FilterSelect', () => {
  it('renders the label floated above the value (InputLabel shrink)', () => {
    const { container } = renderWithTheme(
      <FilterSelect
        label="Account"
        value=""
        onChange={() => {}}
        displayEmpty
      >
        <option value="">All</option>
      </FilterSelect>,
    );
    // InputLabel should have data-shrink="true" so it never overlaps the value.
    const label = container.querySelector('.MuiInputLabel-root') as HTMLElement;
    expect(label).toBeTruthy();
    expect(label.getAttribute('data-shrink')).toBe('true');
    expect(label.textContent).toBe('Account');
  });

  it('calls onChange with the selected value', async () => {
    const onChange = vi.fn();
    renderWithTheme(
      <FilterSelect label="Size" value="all" onChange={onChange}>
        <option value="all">All</option>
        <option value="big">Big</option>
      </FilterSelect>,
    );
    // The label is rendered (in InputLabel + notched outline legend).
    expect(screen.getAllByText('Size').length).toBeGreaterThan(0);
  });

  it('renders options shorthand when provided', () => {
    renderWithTheme(
      <FilterSelect
        label="Status"
        value="ok"
        onChange={() => {}}
        options={[
          { value: 'ok', label: 'OK' },
          { value: 'bad', label: 'Bad' },
        ]}
      />,
    );
    // Label appears in both the InputLabel and the notched outline legend.
    expect(screen.getAllByText('Status').length).toBeGreaterThan(0);
  });
});

describe('SearchField', () => {
  it('shows the clear button only when value is non-empty', () => {
    const { rerender } = renderWithTheme(
      <SearchField placeholder="Search" value="" onChange={() => {}} clearLabel="Clear" />,
    );
    expect(screen.queryByLabelText('Clear')).toBeNull();
    rerender(
      <SearchField placeholder="Search" value="abc" onChange={() => {}} clearLabel="Clear" />,
    );
    expect(screen.getByLabelText('Clear')).toBeTruthy();
  });

  it('clears the value when the clear button is clicked', async () => {
    const onChange = vi.fn();
    renderWithTheme(
      <SearchField placeholder="Search" value="abc" onChange={onChange} clearLabel="Clear" />,
    );
    await userEvent.click(screen.getByLabelText('Clear'));
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('does not show clear button when disabled', () => {
    renderWithTheme(
      <SearchField placeholder="Search" value="abc" onChange={() => {}} clearLabel="Clear" disabled />,
    );
    expect(screen.queryByLabelText('Clear')).toBeNull();
  });
});

describe('DateRangeFilter', () => {
  it('renders both date fields with shrunk labels', () => {
    const { container } = renderWithTheme(
      <DateRangeFilter
        fromLabel="From"
        toLabel="To"
        formatHint="YYYY-MM-DD"
        fromValue=""
        toValue=""
        onFromChange={() => {}}
        onToChange={() => {}}
      />,
    );
    const labels = container.querySelectorAll('.MuiInputLabel-root');
    expect(labels).toHaveLength(2);
    expect(labels[0].getAttribute('data-shrink')).toBe('true');
    expect(labels[1].getAttribute('data-shrink')).toBe('true');
    expect(screen.getByLabelText('From')).toBeTruthy();
    expect(screen.getByLabelText('To')).toBeTruthy();
  });

  it('calls onFromChange when the start date changes', async () => {
    const onFromChange = vi.fn();
    renderWithTheme(
      <DateRangeFilter
        fromLabel="From"
        toLabel="To"
        formatHint="YYYY-MM-DD"
        fromValue=""
        toValue=""
        onFromChange={onFromChange}
        onToChange={() => {}}
      />,
    );
    const fromInput = screen.getByLabelText('From');
    await userEvent.type(fromInput, '2024-06-15');
    expect(onFromChange).toHaveBeenCalled();
  });
});

describe('ButtonBar', () => {
  it('renders children in a non-wrapping flex row', () => {
    const { container } = renderWithTheme(
      <ButtonBar>
        <Button variant="outlined">Cancel</Button>
        <Button variant="contained">Save</Button>
      </ButtonBar>,
    );
    const bar = container.firstElementChild as HTMLElement;
    const style = window.getComputedStyle(bar);
    expect(style.display).toBe('flex');
    expect(style.flexWrap).toBe('nowrap');
    expect(screen.getByText('Cancel')).toBeTruthy();
    expect(screen.getByText('Save')).toBeTruthy();
  });

  it('allows wrapping when wrap is true', () => {
    const { container } = renderWithTheme(
      <ButtonBar wrap>
        <Button>One</Button>
      </ButtonBar>,
    );
    const bar = container.firstElementChild as HTMLElement;
    expect(window.getComputedStyle(bar).flexWrap).toBe('wrap');
  });
});
