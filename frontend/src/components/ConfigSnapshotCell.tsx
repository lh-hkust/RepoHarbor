import { Typography } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import type { RuntimeConfigSnapshot } from '../domain';
import { logger } from '../utils/logger';

interface ConfigSnapshotCellProps {
  snapshot: string | null;
}

export function ConfigSnapshotCell({ snapshot }: ConfigSnapshotCellProps) {
  const { t } = useConfig();

  if (!snapshot) {
    return <Typography variant="caption" color="text.secondary">{t('snapshotExpired')}</Typography>;
  }

  try {
    const config: RuntimeConfigSnapshot = JSON.parse(snapshot);
    const parts: string[] = [config.root_path];
    if (config.branch) parts.push(config.branch);
    if (config.item_type) parts.push(config.item_type === 'release' ? t('releases') : t('source'));

    return (
      <Typography variant="caption" color="text.secondary" title={snapshot}>
        {parts.join(' / ')}
      </Typography>
    );
  } catch (e) {
    logger.warn('config snapshot cell: parse failed:', e);
    return <Typography variant="caption" color="text.secondary">—</Typography>;
  }
}
