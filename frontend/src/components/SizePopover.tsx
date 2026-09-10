import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';

interface SizePopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function SizePopover({ repoId, anchorRef, onClose }: SizePopoverProps) {
  const { t } = useConfig();
  const [items, setItems] = useState<SyncItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      setItems(data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [repoId]);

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

  const total = items?.reduce((sum, i) => sum + i.storage_size, 0) ?? 0;

  return (
    <div ref={popoverRef} className="absolute z-50 mt-2 w-72 bg-white dark:bg-gray-800 border rounded shadow-lg p-3">
      <div className="text-sm font-medium mb-2">{t('sizeBreakdown')}</div>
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
              <span className="text-gray-500">{formatSize(item.storage_size)}</span>
            </div>
          ))}
          <div className="border-t pt-1 mt-1 flex justify-between font-medium text-sm">
            <span>{t('total')}</span>
            <span>{formatSize(total)}</span>
          </div>
        </div>
      ) : (
        <div className="text-sm text-gray-500">{t('noSyncItems')}</div>
      )}
    </div>
  );
}