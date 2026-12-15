// Dock list of the storage overview (v2): one line per dock with its name,
// scanned usage and file count, plus the "View repositories" entry that
// opens the per-dock drill-down in the ranking block. Purely presentational.
import { Box, Button, Typography } from '@mui/material';
import type { DockStorageStats } from '../../domain';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StorageChartCard } from './StorageChartCard';

export interface StorageDockListProps {
  /** Translation function injected by the page; the component never reads the language state. */
  t: (key: TranslationKey) => string;
  /** /api/stats/storage docks[] fetched by the page. */
  docks: DockStorageStats[];
  /** Opens the drill-down of a dock; the entry is not rendered without it. */
  onViewDockRepos?: (dockId: string) => void;
}

/** Dock rows, largest scanned usage first (stable for equal sizes). */
export function toDockRows(docks: DockStorageStats[]): DockStorageStats[] {
  return docks
    .map((dock, index) => ({ dock, index }))
    .sort((a, b) => b.dock.dock_path_size.total_size - a.dock.dock_path_size.total_size || a.index - b.index)
    .map((entry) => entry.dock);
}

/**
 * One line per dock: name, scanned usage and file count, with a "View
 * repositories" entry per line. Purely presentational.
 */
export function StorageDockList({ t, docks, onViewDockRepos }: StorageDockListProps) {
  const rows = toDockRows(docks);
  return (
    <StorageChartCard heading={t('docks')} data-testid="storage-dock-list">
      {rows.length === 0 ? (
        <Box>
          <Typography variant="body2">{t('storageNoDocks')}</Typography>
          <Typography variant="caption" color="text.secondary">
            {t('storageNoDocksHint')}
          </Typography>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }} data-testid="dock-rows">
          {rows.map((dock) => (
            <Box
              key={dock.dock_id}
              data-dock-id={dock.dock_id}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                px: 1,
                minHeight: 36,
                borderRadius: 1,
                borderBottom: '1px solid',
                borderColor: 'custom.borderSubtle',
                '&:last-child': { borderBottom: 'none' },
              }}
            >
              <Typography variant="body2" noWrap title={dock.dock_name} sx={{ flex: '0 1 45%', minWidth: 60 }}>
                {dock.dock_name}
              </Typography>
              <Typography variant="body2" sx={{ ml: 'auto', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {formatSize(dock.dock_path_size.total_size)}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {`${dock.dock_path_size.files_count.toLocaleString('en-US')} ${t('storageFiles')}`}
              </Typography>
              {onViewDockRepos !== undefined && (
                <Button size="small" onClick={() => onViewDockRepos(dock.dock_id)} sx={{ p: 0, minWidth: 0, whiteSpace: 'nowrap' }}>
                  {t('storageDockViewRepos')}
                </Button>
              )}
            </Box>
          ))}
        </Box>
      )}
    </StorageChartCard>
  );
}
