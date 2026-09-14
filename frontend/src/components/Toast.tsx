import { Snackbar, Alert } from '@mui/material';

export function Toast({ message, type, onDismiss }: { message: string; type: 'success' | 'error'; onDismiss: () => void }) {
  return (
    <Snackbar open autoHideDuration={3000} onClose={onDismiss} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
      <Alert severity={type} onClose={onDismiss}>{message}</Alert>
    </Snackbar>
  );
}
