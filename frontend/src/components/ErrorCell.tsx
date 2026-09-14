import { useState } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';
import * as Dialog from '@radix-ui/react-dialog';
import { useConfig } from '../context/ConfigContext';

interface ErrorCellProps {
  message: string | null;
  category: string | null;
}

const InfoIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <circle cx="12" cy="12" r="10" /><line x1="12" y1="16" x2="12" y2="12" /><line x1="12" y1="8" x2="12.01" y2="8" />
  </svg>
);

export function ErrorCell({ message, category }: ErrorCellProps) {
  const { t } = useConfig();
  const [open, setOpen] = useState(false);

  if (!message) {
    return category ? <span className="badge badge-warning">{category}</span> : <span>—</span>;
  }

  const isLong = message.length > 500;

  return (
    <>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <span className="error-cell" onClick={() => isLong && setOpen(true)} style={{ cursor: isLong ? 'pointer' : 'default' }}>
            <InfoIcon />
            <span className="text-xs text-tertiary" style={{ maxWidth: '300px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {message}
            </span>
          </span>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content className="tooltip-content" style={{ maxWidth: '400px' }}>
            {message}
            <Tooltip.Arrow />
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
      {isLong && (
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="modal-overlay" />
            <Dialog.Content className="modal" style={{ maxWidth: '600px' }}>
              <Dialog.Title>{t('errorDetails')}</Dialog.Title>
              <pre className="error-detail-pre">{message}</pre>
              <button className="btn btn-sm" onClick={() => navigator.clipboard.writeText(message)}>
                {t('copy')}
              </button>
              <div style={{ marginTop: 'var(--space-2)' }}>
                <Dialog.Close asChild>
                  <button className="btn btn-sm">{t('close')}</button>
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </>
  );
}
