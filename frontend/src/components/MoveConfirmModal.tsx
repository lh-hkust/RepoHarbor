interface Props {
  onConfirm: (moveFiles: boolean) => void;
  onClose: () => void;
}

export function MoveConfirmModal({ onConfirm, onClose }: Props) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Move Source</h3>
        <p>Choose how to move this source to the new root:</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginTop: '16px' }}>
          <button className="btn" style={{ textAlign: 'left', padding: '12px' }} onClick={() => onConfirm(false)}>
            <strong>Move task only</strong>
            <br />
            <span style={{ fontSize: '0.85em', color: 'var(--text-secondary)' }}>
              Next sync will clone from scratch
            </span>
          </button>
          <button className="btn" style={{ textAlign: 'left', padding: '12px' }} onClick={() => onConfirm(true)}>
            <strong>Move local files too</strong>
            <br />
            <span style={{ fontSize: '0.85em', color: 'var(--text-secondary)' }}>
              Files will be moved in the background (non-blocking)
            </span>
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
