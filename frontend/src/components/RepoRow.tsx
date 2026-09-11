import { useState, useRef } from 'react';
import type { RepositoryListItem, SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { formatSize } from '../utils/format';
import { StatusPopover } from './StatusPopover';
import { SizePopover } from './SizePopover';

interface RepoRowProps {
  repo: RepositoryListItem;
  onOpenDrawer: (repoId: string) => void;
  onAction: (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => void;
  hasActiveTasks: boolean;
  isPaused: boolean;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLTableRowElement>) => void;
  onDragEnd?: (e: React.DragEvent<HTMLTableRowElement>) => void;
}

const platformColors: Record<string, string> = {
  github: 'badge-accent',
  gitlab: 'badge-warning',
  gitee: 'badge-danger',
};

const statusMap: Record<string, { dot: string; key: 'statusSynced' | 'statusPartial' | 'statusFailed' | 'statusNotSynced' }> = {
  synced: { dot: 'success', key: 'statusSynced' },
  partial: { dot: 'pending', key: 'statusPartial' },
  failed: { dot: 'failed', key: 'statusFailed' },
  not_synced: { dot: 'never', key: 'statusNotSynced' },
};

export function RepoRow({ repo, onOpenDrawer, onAction, hasActiveTasks, isPaused, draggable, onDragStart, onDragEnd }: RepoRowProps) {
  const { t } = useConfig();
  const statusRef = useRef<HTMLTableCellElement>(null);
  const sizeRef = useRef<HTMLTableCellElement>(null);
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [showSizePopover, setShowSizePopover] = useState(false);
  const [cachedSyncItems, setCachedSyncItems] = useState<SyncItem[] | null>(null);

  const statusInfo = statusMap[repo.aggregated_status] ?? statusMap['not_synced'];
  const platformClass = platformColors[repo.platform] ?? 'badge-neutral';
  const platformLabel = repo.platform.charAt(0).toUpperCase() + repo.platform.slice(1);
  const dockNames = repo.dock_names ?? [];

  return (
    <>
      <tr
        className="repo-row cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800"
        draggable={draggable}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onClick={() => onOpenDrawer(repo.id)}
      >
        <td>
          <div className="flex-col gap-1">
            <div className="flex-row gap-2 items-center">
              <span className={`badge ${platformClass}`}>{platformLabel}</span>
              <span className="repo-name text-sm font-medium">{repo.repo}</span>
            </div>
            <div className="flex-row gap-2 items-center">
              <span className="text-xs text-tertiary">{repo.owner}</span>
              {repo.sync_item_count > 0 && (
                <span className="badge badge-neutral">
                  {t('syncItemCount').replace('{count}', String(repo.sync_item_count))}
                </span>
              )}
            </div>
          </div>
        </td>
        <td>
          {dockNames.length > 0 ? (
            <span className="text-sm">{dockNames.join(', ')}</span>
          ) : (
            <span className="text-tertiary text-xs">—</span>
          )}
        </td>
        <td
          ref={statusRef}
          onClick={(e) => { e.stopPropagation(); setShowStatusPopover((v) => !v); }}
          style={{ position: 'relative', cursor: 'pointer' }}
        >
          <div className="flex-row gap-1 items-center">
            <span className={`status-dot ${statusInfo.dot}`} />
            <span className="text-xs">{t(statusInfo.key)}</span>
            {repo.has_dirty_items && (
              <span className="badge badge-warning">{t('configChanged')}</span>
            )}
          </div>
          {showStatusPopover && (
            <StatusPopover
              repoId={repo.id}
              anchorRef={statusRef}
              onClose={() => setShowStatusPopover(false)}
              initialItems={cachedSyncItems}
              onItemsLoaded={setCachedSyncItems}
            />
          )}
        </td>
        <td
          ref={sizeRef}
          onClick={(e) => { e.stopPropagation(); setShowSizePopover((v) => !v); }}
          style={{ position: 'relative', cursor: 'pointer' }}
        >
          <span className="text-xs">{formatSize(repo.total_size)}</span>
          {showSizePopover && (
            <SizePopover
              repoId={repo.id}
              anchorRef={sizeRef}
              onClose={() => setShowSizePopover(false)}
              initialItems={cachedSyncItems}
              onItemsLoaded={setCachedSyncItems}
            />
          )}
        </td>
        <td>
          <div className="repo-actions flex-row gap-1" style={{ opacity: 0 }}>
            {hasActiveTasks ? (
              <button
                className="btn btn-sm btn-ghost"
                title={t('stopAll')}
                onClick={(e) => { e.stopPropagation(); onAction('stop', repo); }}
              >
                ■
              </button>
            ) : (
              <button
                className="btn btn-sm btn-ghost"
                title={t('syncAll')}
                onClick={(e) => { e.stopPropagation(); onAction('sync', repo); }}
              >
                ↻
              </button>
            )}
            {isPaused ? (
              <button
                className="btn btn-sm btn-ghost"
                title={t('resumeSchedule')}
                onClick={(e) => { e.stopPropagation(); onAction('resume', repo); }}
              >
                ▶
              </button>
            ) : (
              <button
                className="btn btn-sm btn-ghost"
                title={t('pauseSchedule')}
                onClick={(e) => { e.stopPropagation(); onAction('pause', repo); }}
              >
                ⏸
              </button>
            )}
            <button
              className="btn btn-sm btn-ghost"
              title={t('deleteRepository')}
              onClick={(e) => { e.stopPropagation(); onAction('delete', repo); }}
            >
              ✕
            </button>
          </div>
        </td>
      </tr>
    </>
  );
}