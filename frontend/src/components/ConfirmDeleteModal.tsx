import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

interface Preview {
  sync_items_count?: number;
  task_records_count?: number;
  has_running_tasks?: boolean;
  has_running_task?: boolean;
  running_item_ids?: string[];
  root_path?: string;
  local_path?: string;
  local_path_exists?: boolean;
  item_type?: string;
  branch?: string;
  dock_name?: string;
}

export function ConfirmDeleteModal({
  type,
  id,
  onConfirm,
  onClose,
}: {
  type: 'dock' | 'item';
  id: string;
  onConfirm: (deleteFiles: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleteFiles, setDeleteFiles] = useState(false);

  useEffect(() => {
    const fetch = async () => {
      try {
        const data = type === 'dock'
          ? await api.dockDeletionPreview(id)
          : await api.itemDeletionPreview(id);
        setPreview(data);
        if (type === 'dock' && data.root_path) setDeleteFiles(true);
        if (type === 'item' && data.local_path_exists) setDeleteFiles(true);
      } catch {
        setPreview(null);
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [id, type]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const hasRunning = type === 'dock' ? preview?.has_running_tasks : preview?.has_running_task;
  const taskCount = preview?.task_records_count ?? 0;
  const itemCount = preview?.sync_items_count ?? 0;
  const localPath = type === 'dock' ? preview?.root_path : preview?.local_path;
  const localPathExists = type === 'dock' ? true : preview?.local_path_exists;

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '480px' }}>
        <h3 className="modal-title">
          {type === 'dock' ? t('deleteDock') : t('deleteSyncItem')}
        </h3>

        {loading && <p className="text-secondary text-sm">{t('loading')}</p>}

        {!loading && hasRunning && (
          <div className="alert alert-danger" style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-sm)', background: 'var(--danger)', color: 'white', marginBottom: 'var(--space-3)' }}>
            {t('cannotDeleteRunning')}
          </div>
        )}

        {!loading && !hasRunning && (
          <>
            {type === 'dock' && (
              <div style={{ marginBottom: 'var(--space-3)' }}>
                <p style={{ fontWeight: 600 }}>{preview?.dock_name}</p>
                <p className="text-secondary text-sm" style={{ marginTop: 'var(--space-1)' }}>{preview?.root_path}</p>
              </div>
            )}

            {type === 'item' && (
              <div style={{ marginBottom: 'var(--space-3)' }}>
                <p style={{ fontWeight: 600 }}>{preview?.item_type} / {preview?.branch}</p>
                {preview?.local_path && (
                  <p className="text-secondary text-sm" style={{ marginTop: 'var(--space-1)', wordBreak: 'break-all' }}>{preview.local_path}</p>
                )}
              </div>
            )}

            <div style={{ padding: 'var(--space-3)', background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-3)' }}>
              {type === 'dock' && itemCount > 0 && (
                <p className="text-sm" style={{ marginBottom: 'var(--space-1)' }}>
                  {t('willDeleteItems').replace('{count}', String(itemCount))}
                </p>
              )}
              {taskCount > 0 && (
                <p className="text-sm" style={{ marginBottom: 'var(--space-1)' }}>
                  {t('willDeleteTasks').replace('{count}', String(taskCount))}
                </p>
              )}
              {type === 'dock' && itemCount === 0 && taskCount === 0 && (
                <p className="text-sm text-secondary">{t('emptyDock')}</p>
              )}
              {type === 'item' && taskCount === 0 && (
                <p className="text-sm text-secondary">{t('noTaskRecords')}</p>
              )}
            </div>

            {localPath && localPathExists && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', cursor: 'pointer', marginBottom: 'var(--space-3)' }}>
                <input type="checkbox" checked={deleteFiles} onChange={e => setDeleteFiles(e.target.checked)} />
                <span className="text-sm">{t('alsoDeleteFiles')}</span>
              </label>
            )}

            <div className="form-actions">
              <button className="btn" onClick={onClose}>{t('cancel')}</button>
              <button
                className="btn btn-danger"
                disabled={hasRunning}
                onClick={() => onConfirm(deleteFiles)}
              >
                {t('delete')}
              </button>
            </div>
          </>
        )}

        {!loading && hasRunning && (
          <div className="form-actions">
            <button className="btn" onClick={onClose}>{t('close')}</button>
          </div>
        )}
      </div>
    </div>
  );
}
