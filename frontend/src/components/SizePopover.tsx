import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { formatSize } from '../utils/format';

interface SizePopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
  initialItems?: SyncItem[] | null;
  onItemsLoaded?: (items: SyncItem[]) => void;
}

export function SizePopover({ repoId, anchorRef, onClose, initialItems, onItemsLoaded }: SizePopoverProps) {
  const { t } = useConfig();
  const [items, setItems] = useState<SyncItem[] | null>(initialItems ?? null);
  const [loading, setLoading] = useState(!initialItems);
  const [error, setError] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let mounted = true;
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      if (!mounted) return;
      setItems(data);
      setLoading(false);
      onItemsLoaded?.(data);
    }).catch((e) => {
      if (!mounted) return;
      setError(e instanceof Error ? e.message : t('loadFailed'));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [repoId]);

  const updatePosition = () => {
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
  };

  useLayoutEffect(() => {
    updatePosition();
    setVisible(true);
    const handleScroll = () => updatePosition();
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleScroll);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleScroll);
    };
  }, []);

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

  const total = items?.reduce((sum, i) => sum + i.storage_size, 0) ?? 0;
  const typeText = (tp: string) => tp === 'source' ? t('source') : t('releases');

  return (
    <div ref={popoverRef} className={`popover ${visible ? 'open' : ''}`} style={{ top: position.top, left: position.left, minWidth: '320px' }} onClick={e => e.stopPropagation()}>
      <div className="popover-header">{t('sizeBreakdown')}</div>
      <div className="popover-body">
        {loading ? (
          <div className="text-secondary text-sm">{t('loading')}</div>
        ) : error ? (
          <div className="text-sm" style={{ color: 'var(--danger)' }}>{error}</div>
        ) : items && items.length > 0 ? (
          <div className="flex-col gap-1">
            {items.map((item) => {
              const pct = total > 0 ? (item.storage_size / total * 100).toFixed(1) : '0.0';
              return (
                <div key={item.id} className="flex-row justify-between text-sm">
                  <span className="flex-row gap-2">
                    <span className={"badge-type " + item.item_type}>{typeText(item.item_type)}</span>
                    <span>{item.branch || '-'}</span>
                  </span>
                  <span className="flex-row gap-2" role="group" aria-label={t('size')}>
                    <span className="text-secondary">{formatSize(item.storage_size)}</span>
                    <span className="text-xs text-tertiary">{pct}%</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-secondary text-sm">{t('noSyncItems')}</div>
        )}
      </div>
      {items && items.length > 0 && (
        <div className="popover-footer">
          <span className="text-sm font-medium">{t('total')}</span>
          <span className="text-sm font-medium">{formatSize(total)}</span>
        </div>
      )}
    </div>
  );
}
