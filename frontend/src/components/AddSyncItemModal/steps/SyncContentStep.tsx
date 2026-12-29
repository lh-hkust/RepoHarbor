import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import type { ClassifyResponse } from '../../../domain';
import { FormField } from '../../shared/FormField';
import { useConfig } from '../../../context/ConfigContext';

export function SyncContentStep(props: {
  itemType: 'source' | 'release';
  branch: string;
  onBranchChange: (v: string) => void;
  branches: string[];
  branchLoading: boolean;
  defaultBranch: string | null;
  branchError: boolean;
  branchErrorCategory: string | null;
  truncated: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  onSearchChange: (v: string) => void;
  subdirectory: string;
  onSubdirectoryChange: (v: string) => void;
  sourceExcludeInput: string;
  onSourceExcludeInputChange: (v: string) => void;
  onSourceExcludeAdd: () => void;
  onSourceExcludeDelete: (pattern: string) => void;
  sourceExcludePatterns: string[];
  mirror: boolean;
  onMirrorChange: (v: boolean) => void;
  keepVersions: number;
  onKeepVersionsChange: (v: number) => void;
  platforms: string;
  onPlatformsChange: (v: string) => void;
  architectures: string;
  onArchitecturesChange: (v: string) => void;
  formats: string;
  onFormatsChange: (v: string) => void;
  includePatterns: string;
  onIncludePatternsChange: (v: string) => void;
  excludePatterns: string;
  onExcludePatternsChange: (v: string) => void;
  checksumProtection: boolean;
  onChecksumProtectionChange: (v: boolean) => void;
  classifyLoading: boolean;
  classifyResult: ClassifyResponse | null;
  classifyError: string | null;
  showClassifyResults: boolean;
  onAutoDetect: () => void;
  /** When true, the source advanced section (mirror / exclude_patterns)
   *  starts expanded. */
  sourceAdvancedDefaultExpanded?: boolean;
  /** When true, the release advanced section (include/exclude patterns,
   *  checksum_protection) starts expanded. */
  releaseAdvancedDefaultExpanded?: boolean;
}) {
  const { t } = useConfig();
  const {
    itemType,
    branch,
    onBranchChange,
    branches,
    branchLoading,
    defaultBranch,
    branchError,
    branchErrorCategory,
    truncated,
    hasMore,
    onLoadMore,
    onSearchChange,
    subdirectory,
    onSubdirectoryChange,
    sourceExcludeInput,
    onSourceExcludeInputChange,
    onSourceExcludeAdd,
    onSourceExcludeDelete,
    sourceExcludePatterns,
    mirror,
    onMirrorChange,
  } = props;
  const platformList = props.platforms
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const archList = props.architectures
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const toggleOs = (os: string, checked: boolean) => {
    const next = checked ? [...platformList, os] : platformList.filter((p) => p !== os);
    props.onPlatformsChange(next.join(', '));
  };

  const toggleArch = (arch: string, checked: boolean) => {
    const next = checked ? [...archList, arch] : archList.filter((a) => a !== arch);
    props.onArchitecturesChange(next.join(', '));
  };

  // Build the options list: pin the default branch at the top (with a ★
  // prefix) if it is not already in the current page of results.
  const defaultBranchLabel = defaultBranch
    ? `${t('defaultBranchLabel')}: ${defaultBranch}`
    : null;
  const pinnedDefault = defaultBranch && !branches.includes(defaultBranch)
    ? [defaultBranch]
    : [];
  const autocompleteOptions = [...pinnedDefault, ...branches];

  const handleListboxScroll = (e: React.UIEvent<HTMLUListElement>) => {
    const el = e.currentTarget;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) {
      onLoadMore();
    }
  };

  if (itemType === 'source') {
    return (
      <>
        <Box sx={{ mb: 2 }}>
          <Autocomplete
            freeSolo
            autoSelect
            aria-label={t('branch')}
            options={autocompleteOptions}
            value={branch}
            onChange={(_, v) => onBranchChange(v || '')}
            onInputChange={(_, inputValue, reason) => {
              // Only react to user input, not programmatic resets.
              if (reason === 'input') {
                onSearchChange(inputValue);
              }
            }}
            loading={branchLoading}
            renderOption={(renderProps, option) => {
              const { key, ...optionProps } = renderProps;
              const isDefault = option === defaultBranch;
              return (
                <Box
                  component="li"
                  key={key}
                  {...optionProps}
                  aria-label={isDefault ? defaultBranchLabel ?? undefined : undefined}
                  title={isDefault ? defaultBranchLabel ?? undefined : undefined}
                  sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
                >
                  {isDefault && <span aria-hidden>★</span>}
                  <Typography variant="body2">{option}</Typography>
                </Box>
              );
            }}
            ListboxProps={{ onScroll: handleListboxScroll }}
            renderInput={(params) => (
              <TextField
                {...params}
                label={t('branch')}
                placeholder={defaultBranch ? `${t('defaultBranchLabel')}: ${defaultBranch}` : t('branchPlaceholder')}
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
                      : hasMore
                        ? t('branchListHasMore')
                        : undefined
                }
              />
            )}
          />
        </Box>

        <Box sx={{ mb: 2 }}>
          <FormField label={t('subdirectory')} helpText={t('subdirectoryHint')}>
            <TextField
              fullWidth
              placeholder="src/"
              value={subdirectory}
              onChange={(e) => onSubdirectoryChange(e.target.value)}
            />
          </FormField>
        </Box>

        {/* Low-frequency source fields (exclude_patterns / mirror) live in a
            collapsed "Advanced" accordion so the common path stays short. */}
        <Accordion
          defaultExpanded={props.sourceAdvancedDefaultExpanded}
          slotProps={{ transition: { unmountOnExit: true } }}
        >
          <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
            <Typography variant="subtitle2">{t('advancedSectionTitle')}</Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Box sx={{ mb: 2 }}>
              <FormField label={t('excludePatterns')} helpText={t('sourceExcludePatternsHint')}>
                <TextField
                  fullWidth
                  placeholder="*.log, node_modules/"
                  value={sourceExcludeInput}
                  onChange={(e) => onSourceExcludeInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      onSourceExcludeAdd();
                    }
                  }}
                  slotProps={{
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <IconButton onClick={onSourceExcludeAdd} edge="end" size="small">
                            <AddOutlined />
                          </IconButton>
                        </InputAdornment>
                      ),
                    },
                  }}
                />
                {sourceExcludePatterns.length > 0 && (
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 1 }}>
                    {sourceExcludePatterns.map((pattern) => (
                      <Chip
                        key={pattern}
                        label={pattern}
                        size="small"
                        onDelete={() => onSourceExcludeDelete(pattern)}
                      />
                    ))}
                  </Box>
                )}
              </FormField>
            </Box>

            <Box sx={{ mb: 2 }}>
              <FormControlLabel
                control={
                  <Checkbox checked={mirror} onChange={(e) => onMirrorChange(e.target.checked)} />
                }
                label={t('mirrorMode')}
              />
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: 'block', mt: 0.5 }}
              >
                {t('mirrorModeHint')}
              </Typography>
            </Box>
          </AccordionDetails>
        </Accordion>
      </>
    );
  }

  return (
    <>
      <Box sx={{ mb: 2 }}>
        <FormField label={t('releaseKeepVersions')} helpText={t('releaseKeepVersionsHint')}>
          <TextField
            fullWidth
            type="number"
            slotProps={{ htmlInput: { min: 0 } }}
            value={props.keepVersions}
            onChange={(e) => {
              const n = Number(e.target.value);
              props.onKeepVersionsChange(Number.isFinite(n) ? n : 0);
            }}
          />
        </FormField>
      </Box>
      <Box sx={{ mb: 2 }}>
        <Button
          variant="outlined"
          onClick={props.onAutoDetect}
          disabled={props.classifyLoading}
          fullWidth
        >
          {props.classifyLoading ? t('autoDetecting') : t('autoDetect')}
        </Button>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {t('autoDetectHint')}
        </Typography>
      </Box>
      {props.showClassifyResults && (
        <Box sx={{ mb: 2 }}>
          <FormField label={t('autoDetectResults')}>
            <Box
              sx={{
                maxHeight: 200,
                overflowY: 'auto',
                border: 1,
                borderColor: 'divider',
                borderRadius: 1,
                p: 1,
              }}
            >
              {props.classifyLoading && (
                <Typography variant="body2">{t('autoDetecting')}</Typography>
              )}
              {props.classifyError && (
                <Typography variant="body2" sx={{ color: 'error.main' }}>
                  {t('autoDetectError')}: {props.classifyError}
                </Typography>
              )}
              {props.classifyResult && props.classifyResult.assets.length === 0 && (
                <Typography variant="body2">{t('autoDetectNoResults')}</Typography>
              )}
              {props.classifyResult && props.classifyResult.assets.length > 0 && (
                <TableContainer>
                  <Table size="small" sx={{ width: '100%' }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('tableFile')}</TableCell>
                        <TableCell align="center">{t('tableOs')}</TableCell>
                        <TableCell align="center">{t('tableArch')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {props.classifyResult.assets.map((asset) => (
                        <TableRow key={asset.name}>
                          <TableCell sx={{ wordBreak: 'break-all' }}>{asset.name}</TableCell>
                          <TableCell align="center">
                            {asset.os ?? t('autoDetectUnidentified')}
                          </TableCell>
                          <TableCell align="center">
                            {asset.arch ?? t('autoDetectUnidentified')}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          </FormField>
        </Box>
      )}
      <Box sx={{ mb: 2 }}>
        <FormField label={t('releaseOs')} helpText={t('releaseOsHint')}>
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
            {(['win', 'linux', 'macos'] as const).map((os) => (
              <FormControlLabel
                key={os}
                control={
                  <Checkbox
                    checked={platformList.includes(os)}
                    onChange={(e) => toggleOs(os, e.target.checked)}
                    size="small"
                  />
                }
                label={os === 'win' ? t('osWindows') : os === 'linux' ? t('osLinux') : t('osMacos')}
              />
            ))}
          </Box>
        </FormField>
      </Box>
      <Box sx={{ mb: 2 }}>
        <FormField label={t('releaseArchitecture')} helpText={t('releaseArchitectureHint')}>
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
            {(['x64', 'arm64', 'x86'] as const).map((arch) => (
              <FormControlLabel
                key={arch}
                control={
                  <Checkbox
                    checked={archList.includes(arch)}
                    onChange={(e) => toggleArch(arch, e.target.checked)}
                    size="small"
                  />
                }
                label={
                  arch === 'x64' ? t('archX64') : arch === 'arm64' ? t('archArm64') : t('archX86')
                }
              />
            ))}
          </Box>
        </FormField>
      </Box>
      <Box sx={{ mb: 2 }}>
        <FormField label={t('releaseFormats')} helpText={t('releaseFormatsHint')}>
          <TextField
            fullWidth
            placeholder="exe, msi, dmg, zip"
            value={props.formats}
            onChange={(e) => props.onFormatsChange(e.target.value)}
          />
        </FormField>
      </Box>
      {/* Low-frequency release fields (include/exclude patterns,
          checksum_protection) live in a collapsed "Advanced" accordion. */}
      <Accordion
        defaultExpanded={props.releaseAdvancedDefaultExpanded}
        slotProps={{ transition: { unmountOnExit: true } }}
      >
        <AccordionSummary expandIcon={<ExpandMoreOutlined />}>
          <Typography variant="subtitle2">{t('advancedSectionTitle')}</Typography>
        </AccordionSummary>
        <AccordionDetails>
          <Box sx={{ mb: 2 }}>
            <FormField
              label={t('releaseIncludePatterns')}
              helpText={t('releaseIncludePatternsHint')}
            >
              <TextField
                fullWidth
                multiline
                rows={2}
                placeholder=".*windows.*"
                value={props.includePatterns}
                onChange={(e) => props.onIncludePatternsChange(e.target.value)}
              />
            </FormField>
          </Box>
          <Box sx={{ mb: 2 }}>
            <FormField
              label={t('releaseExcludePatterns')}
              helpText={t('releaseExcludePatternsHint')}
            >
              <TextField
                fullWidth
                multiline
                rows={2}
                placeholder=".*-debug.*"
                value={props.excludePatterns}
                onChange={(e) => props.onExcludePatternsChange(e.target.value)}
              />
            </FormField>
          </Box>
          <Box sx={{ mb: 2 }}>
            <FormControlLabel
              control={
                <Checkbox
                  checked={props.checksumProtection}
                  onChange={(e) => props.onChecksumProtectionChange(e.target.checked)}
                />
              }
              label={t('releaseChecksumProtection')}
            />
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.5 }}
            >
              {t('releaseChecksumProtectionHint')}
            </Typography>
          </Box>
        </AccordionDetails>
      </Accordion>
    </>
  );
}
