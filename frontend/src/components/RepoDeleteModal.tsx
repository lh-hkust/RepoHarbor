import { useState, useEffect } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { RepositoryListItem, DeletePreview } from '../domain';
import { formatSize } from '../utils/format';

interface RepoDeleteModalProps {
  repo: RepositoryListItem;
  onClose: () => void;
  onDeleted: () => void;
}

export function RepoDeleteModal({ repo, onClose, onDeleted }: RepoDeleteModalProps) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    api.getDeletePreview(repo.id).then((data) => {
      if (!mounted) return;
      setPreview(data);
      setLoading(false);
    }).catch((e) => {
      if (!mounted) return;
      setPreviewError(e instanceof Error ? e.message : t('loadFailed'));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [repo.id]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !confirming) onClose();
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose, confirming]);

  const handleConfirm = async () => {
    setConfirming(true);
    setError(null);
    try {
      await api.deleteRepository(repo.id, deleteFiles);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('loadFailed'));
      setConfirming(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget && !confirming) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={t('confirmDelete')}>
        <h3 className="text-lg font-medium mb-4">{t('deleteRepository')}</h3>
        <p className="text-sm text-secondary mb-2">{repo.owner}/{repo.repo}</p>
        {loading ? (
          <div className="text-sm text-secondary">{t('loading')}</div>
        ) : previewError ? (
          <div className="mb-4 text-sm" style={{ color: 'var(--danger)' }}>
            {t('loadFailed')}: {previewError}
          </div>
        ) : preview ? (
          <div className="mb-4">
            <p className="text-sm font-medium mb-2">{t('deleteRepoWarning')}</p>
            <ul className="text-sm flex-col gap-1 ml-4">
              <li>• {t('syncItemsCount').replace('{count}', String(preview.sync_item_count))} ({t('localFiles')})</li>
              <li>• {t('taskRecordsCount').replace('{count}', String(preview.task_count))}</li>
              <li>• {formatSize(preview.total_size)}</li>
            </ul>
            <label className="flex-row gap-2 mt-3 text-sm">
              <input type="checkbox" checked={deleteFiles} onChange={(e) => setDeleteFiles(e.target.checked)} />
              {t('alsoDeleteFiles')}
            </label>
          </div>
        ) : null}
        {error && (
          <div className="mb-4 text-sm" style={{ color: 'var(--danger)' }}>{error}</div>
        )}
        <div className="flex-row justify-end gap-2">
          <button onClick={onClose} className="btn" disabled={confirming}>
            {t('cancel')}
          </button>
          <button
            onClick={handleConfirm}
            className="btn btn-danger"
            disabled={loading || confirming || !!previewError}
          >
            {confirming ? t('deleting') : t('delete')}
          </button>
        </div>
      </div>
    </div>
  );
}
