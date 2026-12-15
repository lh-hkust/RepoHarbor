import { useState, useEffect } from 'react';
import { Snackbar, Alert, Button } from '@mui/material';
import { useNavigate } from 'react-router-dom';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
  action?: { label: string; route?: string };
  /** Rate-limit reset wait in seconds; rendered as a live countdown when set. */
  retryAfter?: number;
  /**
   * T3: aggregation group. Only grouped success toasts merge in short
   * windows (see utils/toastAggregation.ts); bookkeeping fields below are
   * never rendered — Toast and ToastQueue only read the fields above.
   */
  group?: string;
  /** T3: how many same-group successes this entry already merged. */
  count?: number;
  /** T3: arrival time (ms) of the merged burst's first toast. */
  burstStartedAt?: number;
}

const DURATION: Record<ToastType, number> = {
  success: 3000,
  info: 4000,
  warning: 5000,
  error: 6000,
};

interface ToastProps {
  message: string;
  type: ToastType;
  onDismiss: () => void;
  action?: { label: string; route?: string };
  retryAfter?: number;
  /** Formats the live countdown suffix shown when `retryAfter` is set. */
  formatRetryIn?: (seconds: number) => string;
}

export function Toast({ message, type, onDismiss, action, retryAfter, formatRetryIn }: ToastProps) {
  const navigate = useNavigate();
  // A retry window owns this toast's lifetime: the countdown ticks every
  // second and dismisses the toast at zero, so the auto-hide is stretched to
  // the full wait instead of the type's default.
  const hasCountdown = retryAfter !== undefined && retryAfter > 0 && formatRetryIn !== undefined;
  const [secondsLeft, setSecondsLeft] = useState(retryAfter ?? 0);

  useEffect(() => {
    if (!hasCountdown) return;
    const timer = setInterval(() => setSecondsLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(timer);
  }, [hasCountdown]);

  useEffect(() => {
    if (hasCountdown && secondsLeft <= 0) onDismiss();
  }, [hasCountdown, secondsLeft, onDismiss]);

  return (
    <Snackbar
      open
      autoHideDuration={hasCountdown && retryAfter !== undefined ? retryAfter * 1000 : DURATION[type]}
      onClose={onDismiss}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
    >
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
        {hasCountdown && formatRetryIn !== undefined && (
          <span>{` ${formatRetryIn(secondsLeft)}`}</span>
        )}
      </Alert>
    </Snackbar>
  );
}

const MAX_VISIBLE_TOASTS = 5;

export function ToastQueue({
  items,
  onDismiss,
  formatRetryIn,
}: {
  items: ToastItem[];
  onDismiss: (id: number) => void;
  formatRetryIn?: (seconds: number) => string;
}) {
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
        <Toast
          key={item.id}
          message={item.message}
          type={item.type}
          onDismiss={() => onDismiss(item.id)}
          action={item.action}
          retryAfter={item.retryAfter}
          formatRetryIn={formatRetryIn}
        />
      ))}
    </>
  );
}
