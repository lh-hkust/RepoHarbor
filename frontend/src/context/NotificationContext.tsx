import { createContext, useContext, useState, useCallback, useEffect, useRef, useMemo } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { getTranslator } from '../i18n';
import type { Lang, TranslationKey } from '../i18n';
import type { NotificationItem, OperationProgressData, OperationCompletedData, TaskPhase, TaskEvent } from '../domain';
import { useSseReconnect, type ConnectionState } from '../hooks/useSseReconnect';
import { logger } from '../utils/logger';
import { useProgress } from './ProgressContext';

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
const TERMINAL_STATES = ['success', 'failed', 'cancelled', 'interrupted'];

const SSE_EVENT_TYPES: string[] = [
  'sync_started', 'sync_completed', 'sync_failed', 'sync_partial', 'sync_progress',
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

const actionMap: Partial<Record<NotificationType, { labelKey: TranslationKey; route: string }>> = {
  sync_failed: { labelKey: 'notifActionViewDetails', route: '/tasks' },
  sync_partial: { labelKey: 'notifActionViewDetails', route: '/tasks' },
  auth_failed: { labelKey: 'notifActionCheckCredentials', route: '/settings' },
  // ER-13: the storage statistics page lives at /storage-stats.
  disk_warning: { labelKey: 'notifActionViewStorage', route: '/storage-stats' },
  quota_exceeded: { labelKey: 'notifActionViewStorage', route: '/storage-stats' },
};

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
  return {
    id: item.id,
    type: item.event_type as NotificationType,
    severity: item.severity as NotificationSeverity,
    title: item.title,
    message: item.message,
    timestamp: item.timestamp,
    read: item.read,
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
          const timer = setInterval(async () => {
            try {
              const status = await api.getTaskStatus(taskId);
              if (TERMINAL_STATES.includes(status.state)) {
                clearInterval(timer);
                pollTimers.current.delete(taskId);
                const entry = [...activeTaskIds.current.entries()].find(([, id]) => id === taskId);
                if (entry) {
                  activeTaskIds.current.delete(entry[0]);
                }
                persistActiveTasks();
              }
            } catch {
              const now = Date.now();
              if (now - lastPollFailTime.current >= 60000) {
                lastPollFailTime.current = now;
                setPollingFailed(true);
              }
              clearInterval(timer);
              pollTimers.current.delete(taskId);
              const entry = [...activeTaskIds.current.entries()].find(([, id]) => id === taskId);
              if (entry) {
                activeTaskIds.current.delete(entry[0]);
              }
              persistActiveTasks();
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
        if (severityMap[nType]) {
          if (!isNotificationEnabled(nType, notificationSettingsRef.current)) return;
          const eventId = typeof eventData.id === 'string' ? eventData.id :
            typeof eventData.event_id === 'string' ? eventData.event_id :
            `${event.type}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          if (seenIds.current.has(eventId)) {
            return;
          }
          seenIds.current.add(eventId);
          const action = actionMap[nType];
          const t = getTranslator(detectLang());
          const severity = getSeverity(nType);
          const title = typeof eventData.item_name === 'string' ? eventData.item_name :
            typeof eventData.dock_name === 'string' ? eventData.dock_name :
            typeof eventData.path === 'string' ? eventData.path :
            typeof eventData.repository === 'string' ? eventData.repository :
            t('notificationSourceSystem');
          const message = typeof eventData.error === 'string' ? eventData.error :
            typeof eventData.message === 'string' ? eventData.message :
            nType;
          setNotifications(prev =>
            [{
              id: eventId,
              type: nType,
              severity,
              title,
              message,
              timestamp: new Date().toISOString(),
              read: false,
              actionLabel: action ? t(action.labelKey) : undefined,
              actionRoute: action?.route,
            }, ...prev]
          );
        }
        if (event.type === 'sync_progress') {
          syncProgressCallbacks.current.forEach(cb => cb(eventData as SyncProgressEventData));
        }
        if (event.type === 'sync_completed' || event.type === 'sync_failed' || event.type === 'sync_partial') {
          syncEventCallbacks.current.forEach(cb => cb(event.type as string));
        }
        if (event.type === 'operation_progress') {
          operationProgressCallbacks.current.forEach(cb => cb(eventData as unknown as OperationProgressData));
        }
        if (event.type === 'operation_completed') {
          operationCompletedCallbacks.current.forEach(cb => cb(eventData as unknown as OperationCompletedData));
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

  return (
    <NotificationContext.Provider value={{
      notifications, unreadCount, addNotification, createNotification,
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