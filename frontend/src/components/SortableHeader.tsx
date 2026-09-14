interface SortableHeaderProps {
  label: string;
  field: string;
  currentSort: string;
  sortDir: string;
  onSort: (field: string) => void;
}

const ArrowUp = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" />
  </svg>
);
const ArrowDown = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <line x1="12" y1="5" x2="12" y2="19" /><polyline points="19 12 12 19 5 12" />
  </svg>
);
const ArrowNeutral = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ opacity: 0.4 }}>
    <line x1="12" y1="5" x2="12" y2="19" /><polyline points="5 12 12 5 19 12" /><polyline points="5 12 12 19 19 12" />
  </svg>
);

export function SortableHeader({ label, field, currentSort, sortDir, onSort }: SortableHeaderProps) {
  const isActive = currentSort === field;
  const ariaSort = isActive ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  return (
    <th
      role="button"
      tabIndex={0}
      aria-sort={ariaSort as 'ascending' | 'descending' | 'none'}
      onClick={() => onSort(field)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSort(field); } }}
      style={{ cursor: 'pointer', userSelect: 'none' }}
    >
      {label} {isActive ? (sortDir === 'asc' ? <ArrowUp /> : <ArrowDown />) : <ArrowNeutral />}
    </th>
  );
}
