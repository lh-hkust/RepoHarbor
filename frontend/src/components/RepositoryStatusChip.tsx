import { Chip } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { statusSemanticColor } from '../theme/statusColor';
import type { TranslationKey } from '../i18n';

/**
 * T17 (IN-25/VI-31): localized + canonically-tinted status chip for a
 * repository `aggregated_status` (synced/partial/failed/not_synced).
 *
 * The map is lifted verbatim from RepoRow's statusMap so the drawer chip,
 * the repo row and the sync-items page all show the same wording, with the
 * color coming from the canonical statusColor table (not_synced was given
 * an explicit `default` entry there so it is not silently handled).
 */
const AGGREGATED_STATUS_KEYS: Record<string, TranslationKey> = {
  synced: 'statusSynced',
  partial: 'statusPartial',
  failed: 'statusFailed',
  not_synced: 'statusNotSynced',
};

export function RepositoryStatusChip({ status }: { status: string }) {
  const { t } = useConfig();
  const label = AGGREGATED_STATUS_KEYS[status] ?? 'statusNotSynced';
  return <Chip size="small" variant="outlined" color={statusSemanticColor(status)} label={t(label)} />;
}
