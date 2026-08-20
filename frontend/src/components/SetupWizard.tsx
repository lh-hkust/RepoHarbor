import { useState } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { FolderPickerModal } from './FolderPickerModal';

export function SetupWizard({ onComplete }: { onComplete: () => void }) {
  const { t } = useConfig();
  const [step, setStep] = useState(0);
  const [storagePath, setStoragePath] = useState('C:\\RepoMirror');
  const [dockName, setDockName] = useState('Default');
  const [dockPath, setDockPath] = useState('C:\\RepoMirror\\default');
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [showDockFolderPicker, setShowDockFolderPicker] = useState(false);
  const [creating, setCreating] = useState(false);
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  const handleFinish = async () => {
    setCreating(true);
    try {
      await api.createDock(dockName, dockPath);
      await api.updateSettings({ wizard_completed: 'true' });
      onComplete();
    } catch {}
    setCreating(false);
  };

  return (
    <>
      <div
        className="modal-overlay"
        onMouseDown={e => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }}
        onClick={e => {
          if (e.target === e.currentTarget && mouseDownPos) {
            const dx = e.clientX - mouseDownPos.x;
            const dy = e.clientY - mouseDownPos.y;
            if (Math.sqrt(dx * dx + dy * dy) < 5) {}
          }
          setMouseDownPos(null);
        }}
      >
        <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '480px' }}>
          {step === 0 && (
            <>
              <h3 className="modal-title">{t('wizardWelcome')}</h3>
              <p className="text-secondary" style={{ marginTop: 'var(--space-3)' }}>{t('wizardWelcomeDesc')}</p>
              <div className="form-actions">
                <button className="btn btn-primary" onClick={() => setStep(1)}>{t('wizardNext')}</button>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <h3 className="modal-title">{t('wizardStoragePath')}</h3>
              <div className="form-row" style={{ marginTop: 'var(--space-3)' }}>
                <div className="flex-row">
                  <input className="input" value={storagePath} onChange={e => setStoragePath(e.target.value)} />
                  <button className="btn" onClick={() => setShowFolderPicker(true)}>...</button>
                </div>
              </div>
              <div className="form-actions">
                <button className="btn" onClick={() => setStep(0)}>{t('wizardBack')}</button>
                <button className="btn btn-primary" onClick={() => {
                  if (!dockPath || dockPath === 'C:\\RepoMirror\\default') {
                    setDockPath(storagePath + '\\default');
                  }
                  setStep(2);
                }}>{t('wizardNext')}</button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h3 className="modal-title">{t('wizardCreateDock')}</h3>
              <div className="form-row" style={{ marginTop: 'var(--space-3)' }}>
                <label className="form-label">{t('wizardDockName')}</label>
                <input className="input" value={dockName} onChange={e => setDockName(e.target.value)} />
              </div>
              <div className="form-row">
                <label className="form-label">{t('wizardDockPath')}</label>
                <div className="flex-row">
                  <input className="input" value={dockPath} onChange={e => setDockPath(e.target.value)} />
                  <button className="btn" onClick={() => setShowDockFolderPicker(true)}>...</button>
                </div>
              </div>
              <div className="form-actions">
                <button className="btn" onClick={() => setStep(1)}>{t('wizardBack')}</button>
                <button className="btn btn-primary" onClick={() => setStep(3)} disabled={!dockName || !dockPath}>{t('wizardNext')}</button>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h3 className="modal-title">{t('wizardGetStarted')}</h3>
              <p className="text-secondary" style={{ marginTop: 'var(--space-3)' }}>
                {dockName}: {dockPath}
              </p>
              <div className="form-actions">
                <button className="btn" onClick={() => setStep(2)}>{t('wizardBack')}</button>
                <button className="btn btn-primary" onClick={handleFinish} disabled={creating}>
                  {creating ? t('creating') : t('wizardGetStarted')}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {showFolderPicker && (
        <FolderPickerModal
          onSelect={setStoragePath}
          onClose={() => setShowFolderPicker(false)}
        />
      )}
      {showDockFolderPicker && (
        <FolderPickerModal
          onSelect={setDockPath}
          onClose={() => setShowDockFolderPicker(false)}
        />
      )}
    </>
  );
}