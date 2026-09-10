import { useState, useEffect } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { RepositoryListItem } from '../domain';

interface RepoDeleteModalProps {
  repo: RepositoryListItem;
  onClose: () => void;
  onConfirm: (deleteFiles: boolean) => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function RepoDeleteModal({ repo, onClose, onConfirm }: RepoDeleteModalProps) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<{ sync_item_count: number; task_count: number; total_size: number } | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.getDeletePreview(repo.id).then((data) => {
      setPreview(data);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [repo.id]);

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 max-w-md w-full">
        <h3 className="text-lg font-medium mb-4">{t('deleteRepository')}</h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-2">{repo.owner}/{repo.repo}</p>
        {loading ? (
          <div className="text-sm text-gray-500">{t('loading')}</div>
        ) : preview ? (
          <div className="mb-4">
            <p className="text-sm font-medium mb-2">{t('deleteRepoWarning')}</p>
            <ul className="text-sm space-y-1 ml-4">
              <li>• {t('syncItemsCount').replace('{count}', String(preview.sync_item_count))}</li>
              <li>• {t('taskRecordsCount').replace('{count}', String(preview.task_count))}</li>
              <li>• {formatSize(preview.total_size)}</li>
            </ul>
            <label className="flex items-center gap-2 mt-3 text-sm">
              <input type="checkbox" checked={deleteFiles} onChange={(e) => setDeleteFiles(e.target.checked)} />
              {t('alsoDeleteFiles')}
            </label>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 border rounded hover:bg-gray-100 dark:hover:bg-gray-700">
            {t('cancel')}
          </button>
          <button
            onClick={() => onConfirm(deleteFiles)}
            className="px-4 py-2 bg-red-600 text-white rounded hover:bg-red-700"
          >
            {t('delete')}
          </button>
        </div>
      </div>
    </div>
  );
}