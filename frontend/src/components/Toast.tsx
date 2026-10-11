import { Snackbar, Alert, Button } from '@mui/material';
import { useNavigate } from 'react-router-dom';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
  action?: { label: string; route?: string };
}

const DURATION: Record<ToastType, number> = {
  success: 3000,
  info: 4000,
  warning: 5000,
  error: 6000,
};

export function Toast({ message, type, onDismiss, action }: { message: string; type: ToastType; onDismiss: () => void; action?: { label: string; route?: string } }) {
  const navigate = useNavigate();

  return (
    <Snackbar open autoHideDuration={DURATION[type]} onClose={onDismiss} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      <Alert
        severity={type}
        onClose={onDismiss}
        action={action ? (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              if (action.route) navigate(action.route);
              onDismiss();
            }}
          >
            {action.label}
          </Button>
        ) : undefined}
      >
        {message}
      </Alert>
    </Snackbar>
  );
}

const MAX_VISIBLE_TOASTS = 5;

export function ToastQueue({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  const visibleItems = items.length > MAX_VISIBLE_TOASTS
    ? (() => {
        const nonError = items.filter(i => i.type !== 'error');
        const errorToasts = items.filter(i => i.type === 'error');
        const kept = [...errorToasts, ...nonError].slice(0, MAX_VISIBLE_TOASTS);
        const keptIds = new Set(kept.map(k => k.id));
        return items.filter(i => keptIds.has(i.id));
      })()
    : items;
  return (
    <>
      {visibleItems.map(item => (
        <Toast key={item.id} message={item.message} type={item.type} onDismiss={() => onDismiss(item.id)} action={item.action} />
      ))}
    </>
  );
}
