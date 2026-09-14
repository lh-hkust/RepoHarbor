import { TableCell, TableSortLabel } from '@mui/material';

interface SortableHeaderProps {
  label: string;
  field: string;
  currentSort: string;
  sortDir: string;
  onSort: (field: string) => void;
}

export function SortableHeader({ label, field, currentSort, sortDir, onSort }: SortableHeaderProps) {
  const isActive = currentSort === field;
  return (
    <TableCell>
      <TableSortLabel
        active={isActive}
        direction={isActive ? (sortDir as 'asc' | 'desc') : 'asc'}
        onClick={() => onSort(field)}
      >
        {label}
      </TableSortLabel>
    </TableCell>
  );
}
