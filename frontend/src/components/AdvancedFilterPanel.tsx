import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Collapse,
  Select,
  MenuItem,
  TextField,
  InputAdornment,
  Typography,
  Divider,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import FilterListIcon from '@mui/icons-material/FilterList';
import type { Dock } from '../domain';

export interface FilterCriteria {
  status?: string[];
  itemType?: string[];
  dockId?: string;
  repoId?: string;
  minSize?: number;
  maxSize?: number;
  dateFrom?: string;
  dateTo?: string;
  searchText?: string;
}

interface AdvancedFilterPanelProps {
  criteria: FilterCriteria;
  onChange: (criteria: FilterCriteria) => void;
  docks?: Dock[];
}

const STATUS_OPTIONS = ['synced', 'syncing', 'error', 'pending', 'idle'];

const ITEM_TYPE_OPTIONS = ['source', 'release'];

export function AdvancedFilterPanel({ criteria, onChange, docks = [] }: AdvancedFilterPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const toggleArrayValue = (key: 'status' | 'itemType', value: string) => {
    const current = criteria[key] ?? [];
    const next = current.includes(value)
      ? current.filter(v => v !== value)
      : [...current, value];
    onChange({ ...criteria, [key]: next.length > 0 ? next : undefined });
  };

  const handleReset = () => {
    onChange({});
  };

  return (
    <Box sx={{ px: 3, pb: 1.5 }}>
      <Button
        size="small"
        variant="outlined"
        startIcon={<FilterListIcon />}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Hide Filters' : 'Filters'}
      </Button>
      <Collapse in={expanded}>
        <Box sx={{ mt: 2 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 2 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Status</Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {STATUS_OPTIONS.map(opt => {
                  const selected = criteria.status?.includes(opt) ?? false;
                  return (
                    <Chip
                      key={opt}
                      label={opt}
                      size="small"
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      onClick={() => toggleArrayValue('status', opt)}
                    />
                  );
                })}
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Item Type</Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {ITEM_TYPE_OPTIONS.map(opt => {
                  const selected = criteria.itemType?.includes(opt) ?? false;
                  return (
                    <Chip
                      key={opt}
                      label={opt}
                      size="small"
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      onClick={() => toggleArrayValue('itemType', opt)}
                    />
                  );
                })}
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Dock</Typography>
              <Select
                size="small"
                value={criteria.dockId ?? ''}
                displayEmpty
                onChange={e => onChange({ ...criteria, dockId: e.target.value || undefined })}
              >
                <MenuItem value="">All Docks</MenuItem>
                {docks.map(dock => (
                  <MenuItem key={dock.id} value={dock.id}>{dock.name}</MenuItem>
                ))}
              </Select>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Search</Typography>
              <TextField
                size="small"
                placeholder="Search..."
                value={criteria.searchText ?? ''}
                onChange={e => onChange({ ...criteria, searchText: e.target.value || undefined })}
                slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
              />
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Size Range (MB)</Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField
                  size="small"
                  type="number"
                  placeholder="Min"
                  value={criteria.minSize ?? ''}
                  onChange={e => onChange({ ...criteria, minSize: e.target.value ? Number(e.target.value) : undefined })}
                  slotProps={{ input: { endAdornment: <InputAdornment position="end">MB</InputAdornment> } }}
                />
                <Typography color="text.secondary">—</Typography>
                <TextField
                  size="small"
                  type="number"
                  placeholder="Max"
                  value={criteria.maxSize ?? ''}
                  onChange={e => onChange({ ...criteria, maxSize: e.target.value ? Number(e.target.value) : undefined })}
                  slotProps={{ input: { endAdornment: <InputAdornment position="end">MB</InputAdornment> } }}
                />
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">Date Range</Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField
                  size="small"
                  type="date"
                  value={criteria.dateFrom ?? ''}
                  onChange={e => onChange({ ...criteria, dateFrom: e.target.value || undefined })}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
                <Typography color="text.secondary">—</Typography>
                <TextField
                  size="small"
                  type="date"
                  value={criteria.dateTo ?? ''}
                  onChange={e => onChange({ ...criteria, dateTo: e.target.value || undefined })}
                  slotProps={{ inputLabel: { shrink: true } }}
                />
              </Box>
            </Box>
          </Box>

          <Divider sx={{ my: 2 }} />

          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'flex-end' }}>
            <Button size="small" variant="outlined" onClick={handleReset}>Reset</Button>
            <Button size="small" variant="contained" onClick={() => onChange(criteria)}>Apply</Button>
          </Box>
        </Box>
      </Collapse>
    </Box>
  );
}
