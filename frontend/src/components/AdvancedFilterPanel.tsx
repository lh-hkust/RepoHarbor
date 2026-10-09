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
import { useConfig } from '../context/ConfigContext';
import type { TranslationKey } from '../i18n';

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

const STATUS_OPTIONS: { value: string; labelKey: TranslationKey }[] = [
  { value: 'success', labelKey: 'statusSuccess' },
  { value: 'failed', labelKey: 'statusFailed' },
  { value: 'running', labelKey: 'statusRunning' },
  { value: 'pending', labelKey: 'statusPending' },
  { value: 'cancelled', labelKey: 'statusCancelled' },
  { value: 'interrupted', labelKey: 'statusInterrupted' },
];

const ITEM_TYPE_OPTIONS: { value: string; labelKey: TranslationKey }[] = [
  { value: 'source', labelKey: 'source' },
  { value: 'release', labelKey: 'releases' },
];

export function AdvancedFilterPanel({ criteria, onChange, docks = [] }: AdvancedFilterPanelProps) {
  const { t } = useConfig();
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
        {expanded ? t('hideFilters') : t('filters')}
      </Button>
      <Collapse in={expanded}>
        <Box sx={{ mt: 2 }}>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 2 }}>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('status')}</Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {STATUS_OPTIONS.map(opt => {
                  const selected = criteria.status?.includes(opt.value) ?? false;
                  return (
                    <Chip
                      key={opt.value}
                      label={t(opt.labelKey)}
                      size="small"
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      onClick={() => toggleArrayValue('status', opt.value)}
                    />
                  );
                })}
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('type')}</Typography>
              <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                {ITEM_TYPE_OPTIONS.map(opt => {
                  const selected = criteria.itemType?.includes(opt.value) ?? false;
                  return (
                    <Chip
                      key={opt.value}
                      label={t(opt.labelKey)}
                      size="small"
                      color={selected ? 'primary' : 'default'}
                      variant={selected ? 'filled' : 'outlined'}
                      onClick={() => toggleArrayValue('itemType', opt.value)}
                    />
                  );
                })}
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('dockColumn')}</Typography>
              <Select
                size="small"
                value={criteria.dockId ?? ''}
                displayEmpty
                onChange={e => onChange({ ...criteria, dockId: e.target.value || undefined })}
              >
                <MenuItem value="">{t('allDocks')}</MenuItem>
                {docks.map(dock => (
                  <MenuItem key={dock.id} value={dock.id}>{dock.name}</MenuItem>
                ))}
              </Select>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('filterSearch')}</Typography>
              <TextField
                size="small"
                placeholder={t('filterSearchPlaceholder')}
                value={criteria.searchText ?? ''}
                onChange={e => onChange({ ...criteria, searchText: e.target.value || undefined })}
                slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
              />
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('filterSizeRangeMb')}</Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                <TextField
                  size="small"
                  type="number"
                  placeholder={t('filterMin')}
                  value={criteria.minSize ?? ''}
                  onChange={e => onChange({ ...criteria, minSize: e.target.value ? Number(e.target.value) : undefined })}
                  slotProps={{ input: { endAdornment: <InputAdornment position="end">{t('unitMB')}</InputAdornment> } }}
                />
                <Typography color="text.secondary">—</Typography>
                <TextField
                  size="small"
                  type="number"
                  placeholder={t('filterMax')}
                  value={criteria.maxSize ?? ''}
                  onChange={e => onChange({ ...criteria, maxSize: e.target.value ? Number(e.target.value) : undefined })}
                  slotProps={{ input: { endAdornment: <InputAdornment position="end">{t('unitMB')}</InputAdornment> } }}
                />
              </Box>
            </Box>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Typography component="label" variant="body2">{t('filterDateRange')}</Typography>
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
            <Button size="small" variant="outlined" onClick={handleReset}>{t('filterReset')}</Button>
            <Button size="small" variant="contained" onClick={() => onChange(criteria)}>{t('filterApply')}</Button>
          </Box>
        </Box>
      </Collapse>
    </Box>
  );
}
