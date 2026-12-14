import {
  Autocomplete,
  Box,
  Chip,
  FormControl,
  FormHelperText,
  MenuItem,
  Select,
  TextField,
  Typography,
} from '@mui/material';
import type { DockListItem, RepositoryListItem } from '../../../domain';
import { FormField } from '../../shared/FormField';
import { useConfig } from '../../../context/ConfigContext';

export function BasicInfoStep({
  repoOptions,
  selectedRepoId,
  onSelectRepo,
  identityLocked,
  itemType,
  onRequestItemTypeChange,
  docks,
  dockId,
  onSelectDock,
  primaryPath,
}: {
  repoOptions: RepositoryListItem[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string | null) => void;
  identityLocked: boolean;
  itemType: 'source' | 'release';
  onRequestItemTypeChange: (newType: 'source' | 'release') => void;
  docks: DockListItem[];
  dockId: string;
  onSelectDock: (dockId: string) => void;
  primaryPath: string | null;
}) {
  const { t } = useConfig();
  const selectedRepoObj = repoOptions.find((r) => r.id === selectedRepoId) || null;

  return (
    <>
      <Box sx={{ mb: 2 }}>
        <FormField label={t('repository')}>
          <Autocomplete
            options={repoOptions}
            getOptionLabel={(option: RepositoryListItem) => `${option.owner}/${option.repo}`}
            value={selectedRepoObj}
            onChange={(_, value) => onSelectRepo(value?.id || null)}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            disabled={identityLocked}
            renderInput={(params) => (
              <TextField {...params} placeholder={t('selectRepoForSyncItem')} />
            )}
          />
        </FormField>
      </Box>

      <Box sx={{ mb: 2 }}>
        <FormField label={t('selectDock')} helpText={t('selectDockHintWizard')}>
          <FormControl fullWidth>
            <Select
              value={dockId}
              onChange={(e) => onSelectDock(e.target.value)}
              disabled={identityLocked}
            >
              {docks.map((d) => (
                <MenuItem key={d.id} value={d.id}>
                  {d.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        </FormField>
        {primaryPath && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mt: 0.5, wordBreak: 'break-all' }}
          >
            {t('dockPathPreviewLabel')}: {primaryPath}
          </Typography>
        )}
      </Box>

      <Box sx={{ mb: 2 }}>
        <FormField label={t('type')} helpText={identityLocked ? t('typeLockedHint') : undefined}>
          {identityLocked ? (
            <FormControl fullWidth>
              <Box sx={{ display: 'flex', alignItems: 'center', minHeight: 40 }}>
                <Chip label={itemType === 'source' ? t('source') : t('releases')} />
              </Box>
            </FormControl>
          ) : (
            <>
              <FormControl fullWidth>
                <Select
                  value={itemType}
                  onChange={(e) => onRequestItemTypeChange(e.target.value as 'source' | 'release')}
                >
                  <MenuItem value="source">{t('source')}</MenuItem>
                  <MenuItem value="release">{t('releases')}</MenuItem>
                </Select>
                <FormHelperText>{t('typeSwitchHint')}</FormHelperText>
              </FormControl>
              <Typography variant="caption" color="text.secondary">
                {t('source')}: {t('typeSourceContentHint')}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {t('releases')}: {t('typeReleaseContentHint')}
              </Typography>
            </>
          )}
        </FormField>
      </Box>
    </>
  );
}
