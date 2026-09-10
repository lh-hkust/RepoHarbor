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

  useEffect(() => {
    if (initialItems) return;
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      setItems(data);
      setLoading(false);
      onItemsLoaded?.(data);
    }).catch(() => setLoading(false));
  }, [repoId, initialItems, onItemsLoaded]);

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

  return (
    <div ref={popoverRef} className="absolute z-50 mt-2 w-80 bg-white dark:bg-gray-800 border rounded shadow-lg p-3">
      <div className="text-sm font-medium mb-2">{t('syncHistory')}</div>
      {loading ? (
        <div className="text-sm text-gray-500">{t('loading')}</div>
      ) : items && items.length > 0 ? (
        <div className="space-y-1">
          {items.map((item) => (
            <div key={item.id} className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 text-xs rounded bg-gray-200 dark:bg-gray-700">{item.item_type}</span>
                <span>{item.branch || '-'}</span>
              </span>
              <span className="flex items-center gap-1">
                <span className={`w-2 h-2 rounded-full ${
                  item.last_status === 'success' ? 'bg-green-500' :
                  item.last_status === 'failed' ? 'bg-red-500' : 'bg-gray-400'
                }`} />
                <span className="text-gray-500 text-xs">{item.last_synced_at || t('notSynced')}</span>
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="text-sm text-gray-500">{t('noSyncItems')}</div>
      )}
    </div>
  );
}