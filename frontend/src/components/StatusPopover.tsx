import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';

interface StatusPopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
  initialItems?: SyncItem[] | null;
  onItemsLoaded?: (items: SyncItem[]) => void;
}

export function StatusPopover({ repoId, anchorRef, onClose, initialItems, onItemsLoaded }: StatusPopoverProps) {
  const { t } = useConfig();
  const [items, setItems] = useState<SyncItem[] | null>(initialItems ?? null);
  const [loading, setLoading] = useState(!initialItems);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  useEffect(() => {
    let mounted = true;
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      if (!mounted) return;
      setItems(data);
      setLoading(false);
      onItemsLoaded?.(data);
    }).catch(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, [repoId]);

  useEffect(() => {
    if (anchorRef.current) {
      const rect = anchorRef.current.getBoundingClientRect();
      const popoverWidth = 320;
      let left = rect.left;
      if (left + popoverWidth > window.innerWidth) {
        left = window.innerWidth - popoverWidth - 8;
      }
      let top = rect.bottom + 4;
      if (top + 300 > window.innerHeight) {
        top = rect.top - 304;
      }
      setPosition({ top, left });
    }
  }, [anchorRef]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node) &&
          anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose, anchorRef]);

  const statusDot = (s: string | null) => s === 'success' ? 'success' : s === 'failed' ? 'failed' : s === 'pending' ? 'pending' : 'never';
  const statusText = (s: string | null) => s === 'success' ? t('statusSuccess') : s === 'failed' ? t('statusFailed') : s === 'pending' ? t('statusPending') : t('statusNever');
  const typeText = (tp: string) => tp === 'source' ? t('source') : t('releases');

  return (
    <div ref={popoverRef} className="popover open" style={{ top: position.top, left: position.left, minWidth: '320px' }}>
      <div className="popover-header">{t('syncHistory')}</div>
      <div className="popover-body">
        {loading ? (
          <div className="text-secondary text-sm">{t('loading')}</div>
        ) : items && items.length > 0 ? (
          <div className="flex-col gap-1">
            {items.map((item) => (
              <div key={item.id} className="flex-row justify-between text-sm">
                <span className="flex-row gap-2">
                  <span className={"badge-type " + item.item_type}>{typeText(item.item_type)}</span>
                  <span>{item.branch || '-'}</span>
                </span>
                <span className="flex-row gap-1">
                  <span className={`status-dot ${statusDot(item.last_status)}`} />
                  <span className="text-xs text-secondary">{statusText(item.last_status)}</span>
                  <span className="text-xs text-tertiary">{item.last_synced_at || t('notSynced')}</span>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-secondary text-sm">{t('noSyncItems')}</div>
        )}
      </div>
      {items && items.length > 0 && (
        <div className="popover-footer">
          <span className="text-sm text-secondary">{items.length} {t('items')}</span>
        </div>
      )}
    </div>
  );
}
