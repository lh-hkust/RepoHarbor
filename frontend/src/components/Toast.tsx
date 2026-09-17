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

export function ToastQueue({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <>
      {items.map(item => (
        <Toast key={item.id} message={item.message} type={item.type} onDismiss={() => onDismiss(item.id)} action={item.action} />
      ))}
    </>
  );
}
