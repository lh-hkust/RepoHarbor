import { useState, useRef, useCallback } from 'react';
import type { ToastItem, ToastType } from '../components/Toast';
import type { TranslationKey } from '../i18n';
import { applyToastAggregation } from '../utils/toastAggregation';

/**
 * T3: the app's toast queue, extracted from App so the short-window
 * aggregation of same-group success toasts is testable with renderHook and
 * fake timers. Behavior is the App's original contract — append, cap the
 * queue at five non-error toasts with errors pinned on top — with one
 * addition: grouped successes merge in short windows first, so the cap acts
 * on the merged stream.
 */

/** The toast shape every emitter hands to addToast (ToastFn's argument). */
export interface AddToastInput {
  message: string;
  type: ToastType;
  action?: { label: string; route?: string };
  retryAfter?: number;
  /** Aggregation group; see utils/toastAggregation.ts. */
  group?: string;
}

/** App's original queue cap: non-error toasts beyond this many are dropped oldest-first. */
const MAX_TOASTS = 5;

/** Aggregated toasts point at the notification center for the per-item detail trail. */
const NOTIFICATIONS_ROUTE = '/notifications';

export function useToastQueue(t: (key: TranslationKey) => string) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastId = useRef(0);

  const addToast = useCallback((toast: AddToastInput) => {
    // Assign the id at call time: several addToast calls can land in one
    // React batch, and evaluating the counter inside the state updater
    // would stamp them all with the same flush-time value (duplicate queue
    // ids, hence duplicate Snackbar keys).
    const id = toastId.current + 1;
    toastId.current = id;
    const nowMs = Date.now();
    setToasts(prev => {
      // Aggregate first: the cap below then applies to the merged stream.
      const aggregated = applyToastAggregation(
        prev,
        { id, ...toast },
        nowMs,
        (count) => t('syncCompletedCount').replace('{count}', String(count)),
      );
      // An aggregated entry (count >= 2) rides the existing action channel
      // with a notification-center link; a single-toast burst keeps whatever
      // action (if any) the emitter gave it.
      const withAggregatedActions = aggregated.map(item =>
        item.group !== undefined && (item.count ?? 0) >= 2
          ? { ...item, action: { label: t('viewNotifications'), route: NOTIFICATIONS_ROUTE } }
          : item,
      );
      if (withAggregatedActions.length <= MAX_TOASTS) return withAggregatedActions;
      const nonError = withAggregatedActions.filter(i => i.type !== 'error');
      const errorToasts = withAggregatedActions.filter(i => i.type === 'error');
      while (nonError.length + errorToasts.length > MAX_TOASTS && nonError.length > 0) {
        nonError.shift();
      }
      return [...errorToasts, ...nonError];
    });
  }, [t]);

  const dismissToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(item => item.id !== id));
  }, []);

  return { toasts, addToast, dismissToast };
}
