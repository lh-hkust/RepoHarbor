import { Box, Typography } from '@mui/material';
import { useConfig } from '../../context/ConfigContext';
import type {
  ClassifyResponse,
  DockListItem,
  RepositoryListItem,
} from '../../domain';
import { BasicInfoStep } from './steps/BasicInfoStep';
import { SyncContentStep } from './steps/SyncContentStep';
import { ExecutionStep } from './steps/ExecutionStep';
import { StorageStep } from './steps/StorageStep';
import {
  shouldExpandSourceAdvanced,
  shouldExpandReleaseAdvanced,
  shouldExpandExecutionAdvanced,
} from './validate';

/** All form state the single-page layout needs to render. Grouped by section
 *  so the contract with `index.tsx` stays readable. */
export interface SinglePageLayoutProps {
  identity: {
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
  };
  content: {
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
  };
  execution: {
    syncFrequencyMode: string;
    onFrequencyModeChange: (mode: string) => void;
    customCron: string;
    onCustomCronChange: (v: string) => void;
    customCronError: boolean;
    priority: number;
    onPriorityChange: (v: number) => void;
    proxy: string;
    onProxyChange: (v: string) => void;
    syncTimeoutMinutes: string;
    onSyncTimeoutChange: (v: string) => void;
  };
  storage: {
    itemId: string | null;
    justCreated: boolean;
    onFinish: () => void;
    onToast: (t: { message: string; type: 'success' | 'error' | 'warning' }) => void;
    primaryPath: string | null;
    localPathOverride: string;
    onLocalPathOverrideChange: (v: string) => void;
  };
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <Typography variant="subtitle1" sx={{ mt: 2, mb: 1, color: 'text.secondary' }}>
      {children}
    </Typography>
  );
}

export function SinglePageLayout(props: SinglePageLayoutProps) {
  const { t } = useConfig();
  const { identity, content, execution, storage } = props;

  return (
    <Box>
      {/* Identity region — read-only after creation. */}
      <SectionTitle>{t('singlePageSectionIdentity')}</SectionTitle>
      <BasicInfoStep
        repoOptions={identity.repoOptions}
        selectedRepoId={identity.selectedRepoId}
        onSelectRepo={identity.onSelectRepo}
        identityLocked={identity.identityLocked}
        itemType={identity.itemType}
        onRequestItemTypeChange={identity.onRequestItemTypeChange}
        docks={identity.docks}
        dockId={identity.dockId}
        onSelectDock={identity.onSelectDock}
        primaryPath={identity.primaryPath}
      />

      {/* Content region — reuses SyncContentStep's field rendering. Source and
          release advanced fields stay collapsed by default unless they hold
          non-default values (auto-expand on edit). */}
      <SectionTitle>{t('singlePageSectionContent')}</SectionTitle>
      <SyncContentStep
        {...content}
        sourceAdvancedDefaultExpanded={shouldExpandSourceAdvanced({
          mirror: content.mirror,
          sourceExcludePatterns: content.sourceExcludePatterns,
        })}
        releaseAdvancedDefaultExpanded={shouldExpandReleaseAdvanced({
          includePatterns: content.includePatterns,
          excludePatterns: content.excludePatterns,
          checksumProtection: content.checksumProtection,
        })}
      />

      {/* Execution region — sync_frequency on top, advanced collapsed. */}
      <SectionTitle>{t('singlePageSectionExecution')}</SectionTitle>
      <ExecutionStep
        {...execution}
        advancedDefaultExpanded={shouldExpandExecutionAdvanced({
          priority: execution.priority,
          proxy: execution.proxy,
          syncTimeoutMinutes: execution.syncTimeoutMinutes,
        })}
      />

      {/* Storage region — only meaningful for an already-created item. */}
      <SectionTitle>{t('singlePageSectionStorage')}</SectionTitle>
      <StorageStep
        itemId={storage.itemId}
        justCreated={storage.justCreated}
        onFinish={storage.onFinish}
        docks={identity.docks}
        onToast={storage.onToast}
        primaryPath={storage.primaryPath}
        localPathOverride={storage.localPathOverride}
        onLocalPathOverrideChange={storage.onLocalPathOverrideChange}
      />
    </Box>
  );
}
