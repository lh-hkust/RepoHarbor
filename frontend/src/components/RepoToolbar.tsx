import { Box, TextField, InputAdornment, FormControl, Select, MenuItem, Button, ToggleButtonGroup, ToggleButton } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useSearchParams } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import type { DockListItem } from '../domain';

interface RepoToolbarProps {
  docks: DockListItem[];
  selectedDock: string | null;
  searchQuery: string;
  onDockChange: (dockId: string | null) => void;
  onSearchChange: (query: string) => void;
  onAddRepo: () => void;
  onBatchAddRepo: () => void;
  onImportFromAccount: () => void;
}

export function RepoToolbar({ docks, selectedDock, searchQuery, onDockChange, onSearchChange, onAddRepo, onBatchAddRepo, onImportFromAccount }: RepoToolbarProps) {
  const { t } = useConfig();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusFilter = searchParams.get('filter') ?? 'all';

  const handleStatusFilterChange = (_: unknown, value: string | null) => {
    const next = value ?? 'all';
    const params = new URLSearchParams(searchParams);
    if (next === 'all') {
      params.delete('filter');
    } else {
      params.set('filter', next);
    }
    setSearchParams(params, { replace: true });
  };

  return (
    <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', px: 2, py: 1.5, flexWrap: 'wrap' }}>
      <TextField
        size="small"
        placeholder={t('searchRepos')}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        sx={{ flex: 1, minWidth: 200 }}
        slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
      />
      <FormControl size="small" sx={{ minWidth: 140, flexShrink: 0 }}>
        <Select
          value={selectedDock ?? ''}
          onChange={(e) => onDockChange(e.target.value || null)}
          displayEmpty
        >
          <MenuItem value="">{t('allDocks')}</MenuItem>
          {docks.map((d) => (
            <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
          ))}
        </Select>
      </FormControl>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={statusFilter}
        onChange={handleStatusFilterChange}
        sx={{ flexShrink: 0 }}
      >
        <ToggleButton value="all">{t('filterStatusAll')}</ToggleButton>
        <ToggleButton value="synced">{t('filterStatusSynced')}</ToggleButton>
        <ToggleButton value="failed">{t('filterStatusFailed')}</ToggleButton>
      </ToggleButtonGroup>
      <Button size="small" variant="contained" onClick={onAddRepo} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
        {t('addRepo')}
      </Button>
      <Button size="small" variant="outlined" onClick={onBatchAddRepo} sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
        {t('batchAddRepos')}
      </Button>
      <Button
        size="small"
        variant="outlined"
        onClick={onImportFromAccount}
        data-tour="import-from-account"
        sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
      >
        {t('accountImportButton')}
      </Button>
    </Box>
  );
}