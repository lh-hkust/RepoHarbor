import {
  Autocomplete,
  Box,
  Chip,
  FormControl,
  FormHelperText,
  MenuItem,
  Select,
  TextField,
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
  branch,
  onBranchChange,
  branches,
  branchLoading,
  defaultBranch,
  branchError,
  branchErrorCategory,
  truncated,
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
  branch: string;
  onBranchChange: (branch: string) => void;
  branches: string[];
  branchLoading: boolean;
  defaultBranch: string | null;
  branchError: boolean;
  branchErrorCategory: string | null;
  truncated: boolean;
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
        <FormField label={t('selectDock')} helpText={t('selectDockHint')}>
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
          )}
        </FormField>
      </Box>

      {itemType === 'source' && (
        <Box sx={{ mb: 2 }}>
          <Autocomplete
            freeSolo
            autoSelect
            aria-label={t('branch')}
            options={branches}
            value={branch}
            onChange={(_, v) => onBranchChange(v || '')}
            loading={branchLoading}
            renderInput={(params) => (
              <TextField
                {...params}
                label={t('branch')}
                placeholder={defaultBranch || 'main'}
                helperText={
                  branchError
                    ? branchErrorCategory === 'auth'
                      ? t('branchErrorAuth')
                      : branchErrorCategory === 'not_found'
                        ? t('branchErrorNotFound')
                        : branchErrorCategory === 'rate_limit'
                          ? t('branchErrorRateLimit')
                          : branchErrorCategory === 'network'
                            ? t('branchErrorNetwork')
                            : t('branchErrorUnknown')
                    : truncated
                      ? t('branchListTruncated')
                      : undefined
                }
              />
            )}
          />
        </Box>
      )}
    </>
  );
}
