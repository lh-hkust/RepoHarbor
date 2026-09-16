import { useState, useRef, useEffect } from 'react';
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

  useEffect(() => { setCachedSyncItems(null); }, [repo.id, repo.aggregated_status, repo.sync_item_count, repo.total_size]);

  useEffect(() => {
    if (!showStatusPopover && !showSizePopover) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as Node;
      const inStatus = statusRef.current?.contains(target);
      const inSize = sizeRef.current?.contains(target);
      if (!inStatus && !inSize) {
        setShowStatusPopover(false);
        setShowSizePopover(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showStatusPopover, showSizePopover]);

  const statusInfo = statusMap[repo.aggregated_status] ?? statusMap['not_synced'];
  const platformLabel = repo.platform.charAt(0).toUpperCase() + repo.platform.slice(1);
  const dockNames = repo.dock_names ?? [];

  const handleStatusClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowSizePopover(false);
    setShowStatusPopover((v) => !v);
  };

  const handleSizeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowStatusPopover(false);
    setShowSizePopover((v) => !v);
  };

  const handleKeyDown = (e: React.KeyboardEvent, handler?: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      handler?.();
    }
  };

  return (
    <>
      <tr
        className="repo-row"
        tabIndex={0}
        draggable={draggable}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onClick={() => onOpenDrawer(repo.id)}
        onKeyDown={(e) => handleKeyDown(e, () => onOpenDrawer(repo.id))}
      >
        <td className="hot-zone">
          <div className="hot-zone-content flex-col gap-1">
            <div className="flex-row gap-2">
              <span className={"badge badge-platform " + repo.platform} style={{ opacity: 0.85 }}>{platformLabel}</span>
              <span className="repo-name" style={{ fontSize: 'var(--font-size-base)', fontWeight: 'var(--font-weight-semibold)' }}>{repo.repo}</span>
            </div>
            <div className="flex-row gap-2">
              <span className="text-xs text-tertiary" style={{ opacity: 0.8 }}>{repo.owner}</span>
              {repo.sync_item_count > 0 && (
                <span className="badge badge-neutral badge-count">
                  {t('syncItemCount').replace('{count}', String(repo.sync_item_count))}
                </span>
              )}
            </div>
          </div>
        </td>
        <td>
          {dockNames.length > 0 ? (
            <span className="dock-names">{dockNames.join(', ')}</span>
          ) : (
            <span className="text-tertiary text-xs">—</span>
          )}
        </td>
        <td
          ref={statusRef}
          tabIndex={0}
          onClick={handleStatusClick}
          onKeyDown={(e) => handleKeyDown(e, () => { setShowSizePopover(false); setShowStatusPopover(v => !v); })}
          className="hot-zone"
        >
          <div className="hot-zone-content flex-row gap-1">
            <span className={`status-dot ${statusInfo.dot}`} />
            <span className="text-xs">{t(statusInfo.key)}</span>
            {isPaused && <span className="badge badge-neutral">{t('paused')}</span>}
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
          tabIndex={0}
          onClick={handleSizeClick}
          onKeyDown={(e) => handleKeyDown(e, () => { setShowStatusPopover(false); setShowSizePopover(v => !v); })}
          className="hot-zone"
        >
          <span className={"hot-zone-content size-cell-content" + (repo.total_size === 0 ? " zero" : "")}>
            {formatSize(repo.total_size)}
          </span>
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
          <div className="repo-actions flex-row gap-1">
            {hasActiveTasks ? (
              <button
                className="action-btn"
                title={t('stopAll')}
                aria-label={t('stopAll')}
                onClick={(e) => { e.stopPropagation(); onAction('stop', repo); }}
              >
                ■
              </button>
            ) : (
              <button
                className="action-btn"
                title={t('syncAll')}
                aria-label={t('syncAll')}
                onClick={(e) => { e.stopPropagation(); onAction('sync', repo); }}
              >
                ↻
              </button>
            )}
            {isPaused ? (
              <button
                className="action-btn"
                title={t('resumeSchedule')}
                aria-label={t('resumeSchedule')}
                onClick={(e) => { e.stopPropagation(); onAction('resume', repo); }}
              >
                ▶
              </button>
            ) : (
              <button
                className="action-btn"
                title={t('pauseSchedule')}
                aria-label={t('pauseSchedule')}
                onClick={(e) => { e.stopPropagation(); onAction('pause', repo); }}
              >
                ⏸
              </button>
            )}
            <button
              className="action-btn action-delete"
              title={t('deleteRepository')}
              aria-label={t('deleteRepository')}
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
