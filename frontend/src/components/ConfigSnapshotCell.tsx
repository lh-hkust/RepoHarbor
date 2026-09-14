import { useConfig } from '../context/ConfigContext';
import type { RuntimeConfigSnapshot } from '../domain';

interface ConfigSnapshotCellProps {
  snapshot: string | null;
}

export function ConfigSnapshotCell({ snapshot }: ConfigSnapshotCellProps) {
  const { t } = useConfig();

  if (!snapshot) {
    return <span className="text-tertiary">{t('snapshotExpired')}</span>;
  }

  try {
    const config: RuntimeConfigSnapshot = JSON.parse(snapshot);
    const parts: string[] = [config.root_path];
    if (config.branch) parts.push(config.branch);
    if (config.item_type) parts.push(config.item_type);

    return (
      <span className="text-xs text-secondary" title={snapshot}>
        {parts.join(' / ')}
      </span>
    );
  } catch {
    return <span className="text-tertiary">—</span>;
  }
}
