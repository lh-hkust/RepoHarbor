import { useState } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DockEditPreview, DockUpdateResponse } from '../domain';

interface Props {
  preview: DockEditPreview;
  dockId: string;
  patch: { name?: string; root_path?: string; naming_strategy?: string; default_proxy?: string | null; default_sync_frequency?: string | null };
  onDone: () => void;
  onClose: () => void;
}

export function DockEditPreviewModal({ preview, dockId, patch, onDone, onClose }: Props) {
  const { t } = useConfig();
  const [moveFiles, setMoveFiles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<DockUpdateResponse | null>(null);

  const formatSize = (bytes: number) => {
    if (bytes === 0) return '—';
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    const mb = kb / 1024;
    if (mb < 1024) return `${mb.toFixed(1)} MB`;
    return `${(mb / 1024).toFixed(1)} GB`;
  };

  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.updateDock(dockId, { ...patch, move_files: moveFiles });
      setResult(res);
      if (res.migration_summary) {
        const s = res.migration_summary;
        if (s.items_failed > 0) {
          // keep modal open to show errors
        } else {
          setTimeout(() => { onDone(); }, 100);
        }
      } else {
        setTimeout(() => { onDone(); }, 100);
      }
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    }
    setSubmitting(false);
  };

  if (result) {
    const s = result.migration_summary;
    return (
      <div className="modal-overlay" onClick={onClose}>
        <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '600px' }}>
          <div className="modal-header">
            <h3>{t('migrationResult')}</h3>
            <button className="modal-close" onClick={onClose}>×</button>
          </div>
          <div className="modal-body">
            {s ? (
              <>
                <div className="flex-col" style={{ gap: 'var(--space-3)' }}>
                  <div className="flex-row" style={{ gap: 'var(--space-4)', justifyContent: 'space-around' }}>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, color: 'var(--success)' }}>{s.items_moved}</div>
                      <div className="text-xs text-secondary">{t('itemsMoved')}</div>
                    </div>
                    <div style={{ textAlign: 'center' }}>
                      <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, color: 'var(--text-secondary)' }}>{s.items_skipped}</div>
                      <div className="text-xs text-secondary">{t('itemsSkipped')}</div>
                    </div>
                    {s.items_failed > 0 && (
                      <div style={{ textAlign: 'center' }}>
                        <div style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, color: 'var(--danger)' }}>{s.items_failed}</div>
                        <div className="text-xs text-secondary">{t('itemsFailed')}</div>
                      </div>
                    )}
                  </div>
                  {s.errors.length > 0 && (
                    <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                      {s.errors.map((err, i) => (
                        <div key={i} style={{ padding: 'var(--space-2)', borderBottom: '1px solid var(--border)', fontSize: 'var(--font-size-sm)' }}>
                          <div style={{ fontWeight: 500 }}>{err.repo_full_name}</div>
                          <div className="text-xs text-secondary">{err.old_path} → {err.new_path}</div>
                          <div className="text-xs" style={{ color: 'var(--danger)' }}>{err.error}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div>{t('dockUpdatedNoMigration')}</div>
            )}
          </div>
          <div className="modal-footer">
            <button className="btn btn-primary" onClick={onClose}>{t('close')}</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '700px' }}>
        <div className="modal-header">
          <h3>{t('editPreviewTitle')}</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="modal-body">
          {preview.has_running_tasks && (
            <div style={{ padding: 'var(--space-2) var(--space-3)', background: 'var(--warning-bg, rgba(255,193,7,0.1))', borderRadius: '6px', marginBottom: 'var(--space-3)', border: '1px solid var(--warning)' }}>
              <span style={{ color: 'var(--warning)' }}>⚠ {t('runningTaskWarning')}</span>
            </div>
          )}

          <div style={{ marginBottom: 'var(--space-3)' }}>
            {preview.root_path_changed && (
              <div className="text-sm" style={{ marginBottom: 'var(--space-1)' }}>
                <strong>{t('rootPath')}:</strong> <code>{preview.old_root_path}</code> → <code>{preview.new_root_path}</code>
              </div>
            )}
            {preview.naming_strategy_changed && (
              <div className="text-sm" style={{ marginBottom: 'var(--space-1)' }}>
                <strong>{t('namingStrategy')}:</strong> <code>{preview.old_naming_strategy}</code> → <code>{preview.new_naming_strategy}</code>
              </div>
            )}
          </div>

          {preview.affected_items.length > 0 ? (
            <table className="task-table" style={{ marginBottom: 'var(--space-3)' }}>
              <thead>
                <tr>
                  <th>{t('repository')}</th>
                  <th>{t('oldPath')}</th>
                  <th>{t('newPath')}</th>
                  <th>{t('files')}</th>
                  <th>{t('size')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.affected_items.map(item => (
                  <tr key={item.item_id}>
                    <td>{item.repo_full_name}</td>
                    <td className="text-xs text-mono" style={{ maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.old_path}
                    </td>
                    <td className="text-xs text-mono" style={{ maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.new_path}
                    </td>
                    <td className="text-xs">
                      {item.is_custom_path ? '—' : item.truncated ? `${item.file_count}+` : item.file_count > 0 ? item.file_count : '—'}
                    </td>
                    <td className="text-xs">{item.is_custom_path ? '—' : item.truncated ? '—' : formatSize(item.total_size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty-state" style={{ marginBottom: 'var(--space-3)' }}>
              <div className="empty-state-hint">{t('noAffectedItems')}</div>
            </div>
          )}

          {preview.items_needing_migration > 0 && !preview.has_running_tasks && (
            <div style={{ marginBottom: 'var(--space-3)' }}>
              <label className="form-label" style={{ fontWeight: 600 }}>{t('migrationOptions')}</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                <label className="flex-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
                  <input type="radio" checked={moveFiles} onChange={() => setMoveFiles(true)} />
                  <span>
                    <strong>{t('moveFiles')}</strong>
                    <span className="form-hint" style={{ display: 'block' }}>{t('moveFilesHint')}</span>
                  </span>
                </label>
                <label className="flex-row" style={{ gap: 'var(--space-2)', cursor: 'pointer' }}>
                  <input type="radio" checked={!moveFiles} onChange={() => setMoveFiles(false)} />
                  <span>
                    <strong>{t('dontMoveFiles')}</strong>
                    <span className="form-hint" style={{ display: 'block' }}>{t('dontMoveFilesHint')}</span>
                  </span>
                </label>
              </div>
            </div>
          )}

          {preview.items_needing_migration > 0 && (
            <div className="text-xs text-secondary" style={{ marginBottom: 'var(--space-2)' }}>
              {t('itemsNeedingMigration')}: <strong>{preview.items_needing_migration}</strong>
              {preview.total_files_to_move > 0 && ` · ${preview.total_files_to_move} ${t('files')} · ${formatSize(preview.total_size_to_move)}`}
            </div>
          )}
        </div>
        {submitError && (
          <div style={{ padding: 'var(--space-2) var(--space-3)', margin: '0 var(--space-4)', background: 'var(--danger-bg, rgba(220,53,69,0.1))', borderRadius: '6px', border: '1px solid var(--danger)' }}>
            <span style={{ color: 'var(--danger)', fontSize: 'var(--font-size-sm)' }}>{submitError}</span>
          </div>
        )}
        <div className="modal-footer">
          <button className="btn" onClick={onClose}>{t('cancel')}</button>
          <button className="btn btn-primary" onClick={handleConfirm} disabled={submitting || preview.has_running_tasks}>
            {submitting ? t('saving') : t('confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}
