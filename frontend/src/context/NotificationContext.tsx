import { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo } from 'react';
import type { ReactNode } from 'react';
import { api, isNotFoundError } from '../api';
import { getTranslator } from '../i18n';
import type { Lang, TranslationKey } from '../i18n';
import type { NotificationItem, OperationProgressData, OperationCompletedData, TaskPhase, TaskEvent } from '../domain';
import { TASK_TERMINAL_STATES, SYNC_TERMINAL_EVENT_TYPES, RUNNING_BADGE_REFRESH_EVENT } from '../domain';
import { useSseReconnect, type ConnectionState } from '../hooks/useSseReconnect';
import { logger } from '../utils/logger';
import { createTrailingThrottle, TERMINAL_REFRESH_WINDOW_MS } from '../utils/trailingThrottle';
import { useProgress } from './ProgressContext';
import { useConfig } from './ConfigContext';

export type NotificationType =
  | 'sync_started'
  | 'sync_completed'
  | 'sync_failed'
  | 'sync_partial'
  | 'sync_progress'
  | 'auth_failed'
  | 'disk_warning'
  | 'dock_created'
  | 'dock_deleted'
  | 'quota_exceeded'
  | 'release_found'
  | 'release_updated'
  | 'system_update';

export type NotificationSeverity = 'success' | 'error' | 'info' | 'warning';

export interface Notification {
  id: string;
  type: NotificationType;
  severity: NotificationSeverity;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  actionLabel?: string;
  actionRoute?: string;
}

export interface NotificationSettings {
  showSyncEvents: boolean;
  showDiskWarnings: boolean;
  showAuthEvents: boolean;
}

export type NotificationFilter = 'all' | 'unread' | 'read';

export type NotificationTypeFilter = Set<NotificationType>;

export interface SyncProgressEventData {
  dock_id?: string;
  item_id?: string;
  phase?: TaskPhase | 'backoff' | 'executing';
  current?: number;
  total?: number;
}

interface NotificationContextValue {
  notifications: Notification[];
  unreadCount: number;
  unreadErrorCount: number;
  addNotification: (n: Omit<Notification, 'id' | 'timestamp' | 'read' | 'severity'>) => void;
  createNotification: (type: NotificationType, title: string, message: string) => void;
  dismissNotification: (id: string) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: (options?: { readOnly?: boolean }) => void;
  notificationSettings: NotificationSettings;
  updateSettings: (partial: Partial<NotificationSettings>) => void;
  filter: NotificationFilter;
  setFilter: (filter: NotificationFilter) => void;
  typeFilter: NotificationTypeFilter;
  toggleTypeFilter: (type: NotificationType) => void;
  clearTypeFilter: () => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMoreError: boolean;
  loadMore: () => void;
  registerActiveTask: (itemId: string, taskId: string) => void;
  unregisterActiveTask: (itemId: string) => void;
  acquirePollSlot: () => boolean;
  releasePollSlot: () => void;
  connectionState: ConnectionState;
  onSyncEvent: (callback: (eventType: string) => void) => () => void;
  onOperationProgress: (callback: (data: OperationProgressData) => void) => () => void;
  onOperationCompleted: (callback: (data: OperationCompletedData) => void) => () => void;
  onSyncProgress: (callback: (data: SyncProgressEventData) => void) => () => void;
  pollingFailed: boolean;
}

const SETTINGS_STORAGE_KEY = 'repoharbor:notification-settings';
const DEBOUNCE_MS = 500;
const SSE_URL = '/api/events/stream';
const LOAD_LIMIT = 50;
const ACTIVE_TASKS_KEY = 'repoharbor:active-task-ids';
const REST_POLL_INTERVAL_MS = 3000;
/** ER-22: consecutive failed status reads a restored poll survives before it gives up. */
const RESTORED_POLL_MAX_FAILURES = 3;
// T17 (ER-35): the polling-recovery terminal table shares the six-value
// task terminal set with useTaskSubscription via TASK_TERMINAL_STATES, so a
// parked awaiting_confirmation/partial task cannot keep the restored
// pollers spinning forever after a page reload.
const TERMINAL_STATES = TASK_TERMINAL_STATES;

const SSE_EVENT_TYPES: string[] = [
  'sync_started', 'sync_completed', 'sync_failed', 'sync_partial', 'sync_progress',
  'sync_awaiting', 'sync_cancelled',
  'auth_failed', 'disk_warning', 'dock_created', 'dock_deleted',
  'quota_exceeded', 'release_found', 'release_updated', 'system_update', 'service_pausing',
  'operation_progress', 'operation_completed',
];

const MAX_CONCURRENT_POLLS = 4;

const defaultSettings: NotificationSettings = {
  showSyncEvents: true,
  showDiskWarnings: true,
  showAuthEvents: true,
};

const severityMap: Partial<Record<NotificationType, NotificationSeverity>> = {
  sync_completed: 'success',
  dock_created: 'success',
  release_found: 'info',
  release_updated: 'info',
  sync_failed: 'error',
  auth_failed: 'error',
  disk_warning: 'error',
  quota_exceeded: 'error',
  sync_started: 'info',
  dock_deleted: 'info',
  system_update: 'info',
  sync_partial: 'warning',
};

function detectLang(): Lang {
  try {
    const saved = localStorage.getItem('repoharbor:lang') ?? localStorage.getItem('lang');
    if (saved === 'zh') return 'zh';
    if (saved === 'auto') {
      return (navigator.language || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }
  } catch { /* ignore */ }
  return 'en';
}

/**
 * T17 (FB-25): terminal-sync notifications land on /tasks pre-scoped to the
 * task so the row is highlighted (TaskHistoryView task_id param), instead
 * of a bare /tasks the user then has to hunt through. task_id comes from
 * the SSE payload; fall back to a bare route when the event carries none.
 */
function buildActionRoute(base: string, taskId?: string): string {
  if (taskId) return `${base}?task_id=${encodeURIComponent(taskId)}`;
  return base;
}

/**
 * FB-25: the event bridge does not put task_id on sync_failed/sync_partial
 * payloads yet (only operation_* events carry it), so fall back to the
 * item's most recent task. That is the task that has just settled, because
 * the task row is written before the terminal event is broadcast.
 * `sync_partial` is a dock-level summary without item_id and stays on the
 * bare route; any lookup failure degrades to the bare route as well.
 */
async function resolveTerminalTaskId(eventData: Record<string, unknown>): Promise<string | undefined> {
  const fromPayload = eventData.task_id;
  if (typeof fromPayload === 'string' && fromPayload) return fromPayload;
  const itemId = eventData.item_id;
  if (typeof itemId !== 'string' || !itemId) return undefined;
  try {
    const tasks = await api.listSyncTasks(itemId, 1);
    return tasks.find(task => task.sync_item_id === itemId)?.id ?? tasks[0]?.id;
  } catch (e) {
    logger.warn('notification: failed to resolve the task of a terminal sync event:', e);
    return undefined;
  }
}

/** Route of the storage statistics page, where a disk scan is started and its result is shown. */
const STORAGE_STATS_ROUTE = '/storage-stats';

/** `item_id` of the pseudo item the service announces an aborted disk scan under. */
const SNAPSHOT_ITEM_ID = 'snapshot';

/**
 * True for the `sync_failed` event of the pseudo item `snapshot`: an aborted
 * disk scan, which is not a sync item and has no task row. Its notification
 * opens the storage page instead of the task list, and no task is looked up
 * for it.
 */
function isAbortedDiskScan(type: NotificationType, eventData: Record<string, unknown>): boolean {
  return type === 'sync_failed' && eventData.item_id === SNAPSHOT_ITEM_ID;
}

const actionMap: Partial<Record<NotificationType, { labelKey: TranslationKey; route: string }>> = {
  sync_failed: { labelKey: 'notifActionViewDetails', route: '/tasks' },
  sync_partial: { labelKey: 'notifActionViewDetails', route: '/tasks' },
  auth_failed: { labelKey: 'notifActionCheckCredentials', route: '/settings' },
  // ER-13: the storage statistics page lives at /storage-stats.
  disk_warning: { labelKey: 'notifActionViewStorage', route: STORAGE_STATS_ROUTE },
  quota_exceeded: { labelKey: 'notifActionViewStorage', route: STORAGE_STATS_ROUTE },
};

/** Types whose action route should be task-scoped when a task_id is present. */
const TASK_SCOPED_ACTION_TYPES = new Set<NotificationType>(['sync_failed', 'sync_partial']);

function isNotificationEnabled(type: NotificationType, settings: NotificationSettings): boolean {
  switch (type) {
    case 'sync_started':
    case 'sync_completed':
    case 'sync_failed':
    case 'sync_partial':
    case 'sync_progress':
      return settings.showSyncEvents;
    case 'disk_warning':
    case 'quota_exceeded':
      return settings.showDiskWarnings;
    case 'auth_failed':
      return settings.showAuthEvents;
    default:
      return true;
  }
}

function getSeverity(type: NotificationType): NotificationSeverity {
  return severityMap[type] ?? 'info';
}

/**
 * T17 (FB-28): the backend routes user-initiated cancellation through
 * broadcast_sync_failed with the status word as the error text, so the raw
 * error would otherwise surface as a red "Sync failed for item: cancelled".
 * Detect those words and downgrade to an informational "Cancelled" notice.
 */
const CANCELLED_ERROR_WORDS = new Set(['cancelled', 'canceled', 'interrupted']);

function isCancelledSyncFailed(type: NotificationType, errorText: string | null): boolean {
  if (type !== 'sync_failed') return false;
  const normalized = errorText?.trim().toLowerCase();
  return normalized !== undefined && CANCELLED_ERROR_WORDS.has(normalized);
}

/**
 * Same event in its persisted shape (rows stored before the backend half of
 * FB-28 lands): severity "error" with the bridge's summary
 * "Sync failed for {item}: cancelled" as the message.
 */
function isCancelledPersistedItem(item: NotificationItem): boolean {
  if (item.event_type !== 'sync_failed') return false;
  const message = item.message.trim().toLowerCase();
  return [...CANCELLED_ERROR_WORDS].some(word => message === word || message.endsWith(`: ${word}`));
}

function loadSettingsFromStorage(): NotificationSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaultSettings;
    const parsed = JSON.parse(raw);
    return { ...defaultSettings, ...parsed };
  } catch (e) {
    logger.warn('notification: settings load from storage failed:', e);
    try {
      localStorage.removeItem(SETTINGS_STORAGE_KEY);
    } catch (e2) {
      logger.warn('notification: settings storage cleanup failed:', e2);
    }
    return defaultSettings;
  }
}

function saveSettingsToStorage(settings: NotificationSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    logger.warn('notification: settings save to storage failed:', e);
  }
}

const VALID_NOTIFICATION_TYPES = new Set<string>(Object.keys(severityMap));
const VALID_SEVERITIES = new Set<string>(['success', 'error', 'info', 'warning']);

function mapApiItem(item: NotificationItem): Notification | null {
  if (!VALID_NOTIFICATION_TYPES.has(item.event_type)) return null;
  if (!VALID_SEVERITIES.has(item.severity)) return null;
  // T17 (FB-28): a cancellation persisted as a failure is downgraded on
  // read, so a reloaded notification center shows the same informational
  // "Cancelled" notice as the live stream instead of a red failure that
  // raises the unread badge.
  const cancelled = isCancelledPersistedItem(item);
  return {
    id: item.id,
    type: item.event_type as NotificationType,
    severity: cancelled ? 'info' : item.severity as NotificationSeverity,
    title: item.title,
    message: cancelled ? getTranslator(detectLang())('notificationCancelled') : item.message,
    timestamp: item.timestamp,
    read: cancelled ? true : item.read,
    actionLabel: item.action_label ?? undefined,
    actionRoute: item.action_route ?? undefined,
  };
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(defaultSettings);
  const notificationSettingsRef = useRef<NotificationSettings>(defaultSettings);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const [typeFilter, setTypeFilter] = useState<NotificationTypeFilter>(new Set());
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const seenIds = useRef<Set<string>>(new Set());
  const settingsSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pollingFailed, setPollingFailed] = useState(false);
  const lastPollFailTime = useRef<number>(0);
  const activeTaskIds = useRef<Map<string, string>>(new Map());
  const pollTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const pollSlotCount = useRef(0);
  const syncEventCallbacks = useRef<Set<(eventType: string) => void>>(new Set());
  const operationProgressCallbacks = useRef<Set<(data: OperationProgressData) => void>>(new Set());
  const operationCompletedCallbacks = useRef<Set<(data: OperationCompletedData) => void>>(new Set());
  const syncProgressCallbacks = useRef<Set<(data: SyncProgressEventData) => void>>(new Set());

  const { updateTaskProgress, hasEventSource, isItemActive } = useProgress();

  useEffect(() => {
    api.listNotifications({ limit: LOAD_LIMIT })
      .then(items => {
        const storedSettings = loadSettingsFromStorage();
        const mapped = items
          .map(mapApiItem)
          .filter((n): n is Notification => n !== null)
          .filter(n => isNotificationEnabled(n.type, storedSettings));
        mapped.forEach(n => seenIds.current.add(n.id));
        setNotifications(mapped);
        setHasMore(items.length === LOAD_LIMIT);
      })
      .catch(e => { logger.error('notification: list fetch failed:', e); });

    const storedSettings = loadSettingsFromStorage();
    setNotificationSettings(storedSettings);
    api.getSettings().then(s => {
      setNotificationSettings({
        showSyncEvents: s.notif_sync_events ?? storedSettings.showSyncEvents,
        showDiskWarnings: s.notif_disk_warnings ?? storedSettings.showDiskWarnings,
        showAuthEvents: s.notif_auth_events ?? storedSettings.showAuthEvents,
      });
    }).catch((e) => { logger.warn('notification: settings fetch failed:', e); });
  }, []);

  const persistActiveTasks = useCallback(() => {
    try {
      const ids = [...activeTaskIds.current.values()];
      if (ids.length > 0) {
        sessionStorage.setItem(ACTIVE_TASKS_KEY, JSON.stringify(ids));
      } else {
        sessionStorage.removeItem(ACTIVE_TASKS_KEY);
      }
    } catch (e) {
      logger.warn('notification: failed to persist active tasks:', e);
    }
  }, []);

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem(ACTIVE_TASKS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (!Array.isArray(parsed)) {
          sessionStorage.removeItem(ACTIVE_TASKS_KEY);
          return;
        }
        const taskIds = parsed.filter((id: unknown): id is string => typeof id === 'string');
        for (const taskId of taskIds) {
          // ER-22: a network blip (or a 5xx while the service restarts) must
          // not drop the task from tracking on the first failed read; only
          // this many consecutive failures do. A 404 stops at once.
          let consecutiveFailures = 0;
          const timer = setInterval(async () => {
            const stopPolling = () => {
              clearInterval(timer);
              pollTimers.current.delete(taskId);
              const entry = [...activeTaskIds.current.entries()].find(([, id]) => id === taskId);
              if (entry) {
                activeTaskIds.current.delete(entry[0]);
              }
              persistActiveTasks();
            };
            try {
              const status = await api.getTaskStatus(taskId);
              consecutiveFailures = 0;
              if (TERMINAL_STATES.includes(status.state)) {
                stopPolling();
              }
            } catch (e) {
              if (isNotFoundError(e)) {
                // The task is gone: polling itself is healthy, so this is not
                // a polling failure and raises no banner.
                stopPolling();
                return;
              }
              consecutiveFailures++;
              if (consecutiveFailures < RESTORED_POLL_MAX_FAILURES) return;
              const now = Date.now();
              if (now - lastPollFailTime.current >= 60000) {
                lastPollFailTime.current = now;
                setPollingFailed(true);
              }
              stopPolling();
            }
          }, REST_POLL_INTERVAL_MS);
          pollTimers.current.set(taskId, timer);
        }
        sessionStorage.removeItem(ACTIVE_TASKS_KEY);
      }
    } catch {
      // graceful degradation
    }

    const timers = pollTimers.current;
    return () => {
      timers.forEach(timer => clearInterval(timer));
      timers.clear();
    };
  }, [persistActiveTasks]);

  useEffect(() => {
    notificationSettingsRef.current = notificationSettings;
  }, [notificationSettings]);

  useEffect(() => {
    saveSettingsToStorage(notificationSettings);
    if (settingsSaveTimer.current) {
      clearTimeout(settingsSaveTimer.current);
    }
    settingsSaveTimer.current = setTimeout(() => {
      api.updateSettings({
        notif_sync_events: notificationSettings.showSyncEvents,
        notif_disk_warnings: notificationSettings.showDiskWarnings,
        notif_auth_events: notificationSettings.showAuthEvents,
      }).catch((e) => { logger.warn('notification: settings update failed:', e); });
    }, DEBOUNCE_MS);
    return () => {
      if (settingsSaveTimer.current) {
        clearTimeout(settingsSaveTimer.current);
      }
    };
  }, [notificationSettings]);

  const addNotification = useCallback(
    (n: Omit<Notification, 'id' | 'timestamp' | 'read' | 'severity'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const severity = getSeverity(n.type);
      setNotifications(prev =>
        [{ ...n, id, severity, timestamp: new Date().toISOString(), read: false }, ...prev]
      );
    },
    []
  );

  const markAsRead = useCallback((id: string) => {
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
    api.markNotificationRead(id).catch(e => { logger.error('notification: mark read failed:', e); });
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    api.markAllNotificationsRead().catch(e => { logger.error('notification: mark all read failed:', e); });
  }, []);

  const clearAll = useCallback((options?: { readOnly?: boolean }) => {
    if (options?.readOnly) {
      setNotifications(prev => prev.filter(n => !n.read));
    } else {
      setNotifications([]);
    }
    api.deleteAllNotifications({ readOnly: options?.readOnly }).catch(e => { logger.error('notification: delete all failed:', e); });
  }, []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
    api.deleteNotification(id).catch(e => { logger.error('notification: delete failed:', e); });
  }, []);

  const updateSettings = useCallback((partial: Partial<NotificationSettings>) => {
    setNotificationSettings(prev => ({ ...prev, ...partial }));
  }, []);

  const toggleTypeFilter = useCallback((type: NotificationType) => {
    setTypeFilter(prev => {
      const next = new Set(prev);
      if (next.has(type)) {
        next.delete(type);
      } else {
        next.add(type);
      }
      return next;
    });
  }, []);

  const clearTypeFilter = useCallback(() => {
    setTypeFilter(new Set());
  }, []);

  const loadMore = useCallback(() => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    setLoadMoreError(false);
    const offset = notifications.length;
    api.listNotifications({ limit: LOAD_LIMIT, offset })
      .then(items => {
        const mapped = items.map(mapApiItem).filter((n): n is Notification => n !== null);
        const newOnes = mapped.filter(n => !seenIds.current.has(n.id));
        newOnes.forEach(n => seenIds.current.add(n.id));
        setNotifications(prev => [...prev, ...newOnes]);
        setHasMore(items.length === LOAD_LIMIT);
      })
      .catch(e => {
        logger.error('notification: load more failed:', e);
        setLoadMoreError(true);
      })
      .finally(() => {
        setLoadingMore(false);
      });
  }, [loadingMore, hasMore, notifications.length]);

  const registerActiveTask = useCallback((itemId: string, taskId: string) => {
    activeTaskIds.current.set(itemId, taskId);
    persistActiveTasks();
  }, [persistActiveTasks]);

  const unregisterActiveTask = useCallback((itemId: string) => {
    const taskId = activeTaskIds.current.get(itemId);
    activeTaskIds.current.delete(itemId);
    if (taskId) {
      const restoredTimer = pollTimers.current.get(taskId);
      if (restoredTimer) {
        clearInterval(restoredTimer);
        pollTimers.current.delete(taskId);
      }
    }
    persistActiveTasks();
  }, [persistActiveTasks]);

  const acquirePollSlot = useCallback(() => {
    if (pollSlotCount.current >= MAX_CONCURRENT_POLLS) return false;
    pollSlotCount.current++;
    return true;
  }, []);

  const releasePollSlot = useCallback(() => {
    if (pollSlotCount.current > 0) pollSlotCount.current--;
  }, []);

  const createNotification = useCallback(
    (type: NotificationType, title: string, message: string) => {
      const action = actionMap[type];
      const t = getTranslator(detectLang());
      addNotification({
        type,
        title,
        message,
        actionLabel: action ? t(action.labelKey) : undefined,
        actionRoute: action?.route,
      });
    },
    [addNotification]
  );

  const unreadCount = useMemo(() => notifications.filter(n => !n.read).length, [notifications]);
  // FB-38: unread error-severity notifications (sync_failed, auth_failed,
  // disk_warning, quota_exceeded) drive the global failure banner. Derived
  // from the same notifications state as unreadCount — no new state, no
  // change to the notification flow or the severity mapping.
  const unreadErrorCount = useMemo(
    () => notifications.filter(n => n.severity === 'error' && !n.read).length,
    [notifications],
  );

  const handleSseMessage = useCallback((data: unknown) => {
    try {
      if (typeof data !== 'object' || data === null) return;
      const event = data as { type?: unknown; data?: unknown };
      if (typeof event.type !== 'string' || typeof event.data !== 'object' || event.data === null) return;
      const eventData = event.data as Record<string, unknown>;
      if (event.type && event.data) {
        if (pollingFailed) {
          setPollingFailed(false);
          window.dispatchEvent(new CustomEvent('repoharbor-toast', {
            detail: { message: 'pollingRecovered', type: 'success', i18n: true },
          }));
        }
        const nType = event.type as NotificationType;
        const isNotifiable = Boolean(severityMap[nType]);
        const eventId = isNotifiable
          ? (typeof eventData.id === 'string' ? eventData.id :
            typeof eventData.event_id === 'string' ? eventData.event_id :
            `${event.type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
          : null;
        if (eventId !== null && seenIds.current.has(eventId)) {
          return;
        }
        if (eventId !== null) seenIds.current.add(eventId);
        if (event.type === 'sync_progress') {
          syncProgressCallbacks.current.forEach(cb => cb(eventData as SyncProgressEventData));
        }
        // T17 (H13/FB-26): every settled-sync event fans out to the global
        // refresh bus (and the existing DashboardView / repository drawer
        // listeners) BEFORE the notification mute switch is consulted —
        // refreshing data must not depend on notification preferences. The
        // set accepts sync_awaiting/sync_cancelled today so the backend
        // adding them (T19) lights the bus up without a frontend change.
        if (SYNC_TERMINAL_EVENT_TYPES.has(event.type)) {
          syncEventCallbacks.current.forEach(cb => cb(event.type as string));
        }
        if (event.type === 'operation_progress') {
          operationProgressCallbacks.current.forEach(cb => cb(eventData as unknown as OperationProgressData));
        }
        if (event.type === 'operation_completed') {
          operationCompletedCallbacks.current.forEach(cb => cb(eventData as unknown as OperationCompletedData));
        }
        if (eventId === null || !isNotificationEnabled(nType, notificationSettingsRef.current)) return;

        const action = actionMap[nType];
        const abortedDiskScan = isAbortedDiskScan(nType, eventData);
        const t = getTranslator(detectLang());
        // FB-28: user-cancelled syncs arrive as sync_failed whose error
        // text is the bare status word; render those as informational
        // "Cancelled" notices instead of red failures.
        const cancelled = isCancelledSyncFailed(nType, typeof eventData.error === 'string' ? eventData.error : null);
        const severity: NotificationSeverity = cancelled ? 'info' : getSeverity(nType);
        const title = typeof eventData.item_name === 'string' ? eventData.item_name :
          typeof eventData.dock_name === 'string' ? eventData.dock_name :
          typeof eventData.path === 'string' ? eventData.path :
          typeof eventData.repository === 'string' ? eventData.repository :
          t('notificationSourceSystem');
        const message = cancelled ? t('notificationCancelled') :
          typeof eventData.error === 'string' ? eventData.error :
          typeof eventData.message === 'string' ? eventData.message :
          nType;
        const actionLabel = action ? t(action.labelKey) : undefined;
        const taskScoped = Boolean(action) && TASK_SCOPED_ACTION_TYPES.has(nType) && !abortedDiskScan;
        const pushNotification = (taskId?: string) => setNotifications(prev =>
          [{
            id: eventId,
            type: nType,
            severity,
            title,
            message,
            timestamp: new Date().toISOString(),
            // A cancellation is the outcome the user asked for: it is listed
            // for the record but must not raise the red unread badge
            // (FB-28: the bell's error count does not increase).
            read: cancelled,
            actionLabel,
            // FB-25: terminal-sync actions carry the task_id so /tasks can
            // pre-select and highlight the row the notification refers to.
            // An aborted disk scan has no such row: its action opens the
            // storage page, where the scan can be started again.
            actionRoute: action
              ? abortedDiskScan
                ? STORAGE_STATS_ROUTE
                : buildActionRoute(action.route, taskScoped ? taskId : undefined)
              : undefined,
          }, ...prev]
        );
        if (taskScoped) {
          void resolveTerminalTaskId(eventData).then(pushNotification);
        } else {
          pushNotification();
        }
      }
    } catch (e) {
      logger.error('notification: sse message parse failed:', e);
    }
  }, [pollingFailed]);

  const onSyncEvent = useCallback((callback: (eventType: string) => void) => {
    syncEventCallbacks.current.add(callback);
    return () => { syncEventCallbacks.current.delete(callback); };
  }, []);

  const onOperationProgress = useCallback((callback: (data: OperationProgressData) => void) => {
    operationProgressCallbacks.current.add(callback);
    return () => { operationProgressCallbacks.current.delete(callback); };
  }, []);

  const onOperationCompleted = useCallback((callback: (data: OperationCompletedData) => void) => {
    operationCompletedCallbacks.current.add(callback);
    return () => { operationCompletedCallbacks.current.delete(callback); };
  }, []);

  const onSyncProgress = useCallback((callback: (data: SyncProgressEventData) => void) => {
    syncProgressCallbacks.current.add(callback);
    return () => { syncProgressCallbacks.current.delete(callback); };
  }, []);

  useEffect(() => {
    const unsubscribe = onSyncProgress((data) => {
      if (!data.item_id) return;
      const itemId = data.item_id;
      if (hasEventSource(itemId)) return;
      if (isItemActive(itemId)) return;
      updateTaskProgress(itemId, {
        type: data.phase === 'clone' ? 'clone_progress' : 'phase_change',
        task_id: itemId,
        phase: data.phase,
        current: data.current,
        total: data.total,
        item_id: itemId,
        dock_id: data.dock_id ?? '',
      } as TaskEvent);
    });
    return unsubscribe;
  }, [onSyncProgress, updateTaskProgress, hasEventSource, isItemActive]);

  const { connectionState } = useSseReconnect(SSE_URL, handleSseMessage, SSE_EVENT_TYPES);

  // T17 (H13/FB-26/ER-26): global terminal-state refresh bus. Any settled
  // sync event (completed/failed/partial/awaiting/cancelled) coalesces in a
  // trailing window and then refreshes the repositories list, the global
  // sync-items list, and the sidebar running-task badge. Views consuming
  // these context collections (repository rows, drawer, sync-items page,
  // scheduler-triggered syncs) therefore converge without a page reload.
  const { refreshRepositories, refreshAllSyncItems } = useConfig();
  const refreshThrottle = useRef(createTrailingThrottle(TERMINAL_REFRESH_WINDOW_MS));
  useEffect(() => {
    // Capture the throttle instance for the cleanup: the ref's current
    // value is stable here, but copying it keeps the cleanup immune to any
    // future re-render churn of the ref holder.
    const throttle = refreshThrottle.current;
    const unsubscribe = onSyncEvent((eventType) => {
      if (!SYNC_TERMINAL_EVENT_TYPES.has(eventType)) return;
      throttle.schedule(() => {
        void refreshRepositories().catch(e => logger.warn('notification: terminal refresh of repositories failed:', e));
        // Background mode: the refresh must not swap a populated sync-items
        // list for a loading spinner (flicker + lost scroll position).
        void refreshAllSyncItems({ background: true }).catch(e => logger.warn('notification: terminal refresh of sync items failed:', e));
        window.dispatchEvent(new CustomEvent(RUNNING_BADGE_REFRESH_EVENT));
      });
    });
    return () => {
      unsubscribe();
      throttle.cancel();
    };
  }, [onSyncEvent, refreshRepositories, refreshAllSyncItems]);

  return (
    <NotificationContext.Provider value={{
      notifications, unreadCount, unreadErrorCount, addNotification, createNotification,
      dismissNotification, markAsRead, markAllAsRead, clearAll,
      notificationSettings, updateSettings, filter, setFilter,
      typeFilter, toggleTypeFilter, clearTypeFilter,
      hasMore, loadingMore, loadMoreError, loadMore,
      registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot, connectionState,
      onSyncEvent, onOperationProgress, onOperationCompleted, onSyncProgress, pollingFailed
    }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationProvider');
  return ctx;
}
