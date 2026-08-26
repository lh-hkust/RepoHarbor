import { useState, useEffect } from 'react';
import { useConfig } from '../context/ConfigContext';
import type { ReleaseSyncPreview } from '../domain';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ReleaseSyncPreviewModal({
  preview,
  previewId,
  onConfirm,
  onCancel,
}: {
  preview: ReleaseSyncPreview;
  previewId: string;
  onConfirm: (previewId: string) => void;
  onCancel: () => void;
}) {
  const { t } = useConfig();
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onCancel]);

  const canConfirm = !preview.requires_secondary_confirmation || confirmed;

  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px' }}>
        <h3 className="modal-title">{t('releaseSyncPreviewTitle')}</h3>
        <p className="text-secondary text-sm" style={{ marginBottom: 'var(--space-3)' }}>{t('releaseSyncPreviewHint')}</p>

        {preview.checksum_protection_enabled && (
          <div style={{ padding: 'var(--space-3)', background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-3)' }}>
            <p className="text-sm text-secondary">{t('checksumProtectionNotice')}</p>
          </div>
        )}

        <div style={{ maxHeight: '300px', overflowY: 'auto', marginBottom: 'var(--space-3)' }}>
          <div style={{ marginBottom: 'var(--space-3)' }}>
            <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 'var(--space-2)' }}>
              {t('filesToDownload')} ({preview.total_download_count})
            </div>
            {preview.to_download.length === 0 ? (
              <p className="text-sm text-secondary">{t('noFilesToDownload')}</p>
            ) : (
              <table className="repo-table" style={{ width: '100%' }}>
                <tbody>
                  {preview.to_download.map((f, i) => (
                    <tr key={i}>
                      <td style={{ wordBreak: 'break-all' }}>{f.path}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatSize(f.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 'var(--space-2)' }}>
              {t('filesToDelete')} ({preview.total_delete_count})
            </div>
            {preview.to_delete.length === 0 ? (
              <p className="text-sm text-secondary">{t('noFilesToDelete')}</p>
            ) : (
              <table className="repo-table" style={{ width: '100%' }}>
                <tbody>
                  {preview.to_delete.map((f, i) => (
                    <tr key={i}>
                      <td style={{ wordBreak: 'break-all' }}>{f.path}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatSize(f.size)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div style={{ padding: 'var(--space-3)', background: 'var(--surface-2)', borderRadius: 'var(--radius-sm)', marginBottom: 'var(--space-3)' }}>
          <div className="flex-row" style={{ justifyContent: 'space-between', marginBottom: 'var(--space-1)' }}>
            <span className="text-sm text-secondary">{t('totalDownloadSize')}</span>
            <span className="text-sm text-mono">{formatSize(preview.total_download_size)}</span>
          </div>
          <div className="flex-row" style={{ justifyContent: 'space-between' }}>
            <span className="text-sm text-secondary">{t('totalDeleteSize')}</span>
            <span className="text-sm text-mono">{formatSize(preview.total_delete_size)}</span>
          </div>
        </div>

        {preview.requires_secondary_confirmation && (
          <div style={{ marginBottom: 'var(--space-3)' }}>
            <div className="alert alert-danger" style={{ padding: 'var(--space-3)', borderRadius: 'var(--radius-sm)', background: 'var(--danger)', color: 'white', marginBottom: 'var(--space-2)' }}>
              {t('secondaryConfirmationWarning')}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', cursor: 'pointer' }}>
              <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
              <span className="text-sm">{t('iUnderstandTheRisks')}</span>
            </label>
          </div>
        )}

        <div className="form-actions">
          <button className="btn" onClick={onCancel}>{t('cancel')}</button>
          <button
            className="btn btn-primary"
            disabled={!canConfirm}
            onClick={() => onConfirm(previewId)}
          >
            {t('confirmSync')}
          </button>
        </div>
      </div>
    </div>
  );
}
