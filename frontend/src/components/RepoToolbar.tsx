import { Box, TextField, InputAdornment, FormControl, Select, MenuItem, Button } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useConfig } from '../context/ConfigContext';
import type { DockListItem } from '../domain';

interface RepoToolbarProps {
  docks: DockListItem[];
  selectedDock: string | null;
  searchQuery: string;
  onDockChange: (dockId: string | null) => void;
  onSearchChange: (query: string) => void;
  onAddRepo: () => void;
}

export function RepoToolbar({ docks, selectedDock, searchQuery, onDockChange, onSearchChange, onAddRepo }: RepoToolbarProps) {
  const { t } = useConfig();
  return (
    <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', px: 2, py: 1 }}>
      <TextField
        size="small"
        fullWidth
        placeholder={t('searchRepos')}
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
      />
      <FormControl size="small" sx={{ minWidth: 140 }}>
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
      <Button size="small" variant="contained" onClick={onAddRepo} sx={{ height: 40 }}>
        {t('addRepo')}
      </Button>
    </Box>
  );
}
