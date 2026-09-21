import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { api } from '../api';
import { useSseReconnect, type ConnectionState } from '../hooks/useSseReconnect';
import { logger } from '../utils/logger';

export type NotificationType =
  | 'sync_started'
  | 'sync_completed'
  | 'sync_failed'
  | 'sync_partial'
  | 'auth_failed'
  | 'disk_warning'
  | 'dock_created'
  | 'dock_deleted'
  | 'quota_exceeded'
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
  emailDigest: boolean;
}

export type NotificationFilter = 'all' | 'unread' | 'read';

interface NotificationContextValue {
  notifications: Notification[];
  unreadCount: number;
  addNotification: (n: Omit<Notification, 'id' | 'timestamp' | 'read' | 'severity'>) => void;
  createNotification: (type: NotificationType, title: string, message: string) => void;
  dismissNotification: (id: string) => void;
  markAsRead: (id: string) => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  notificationSettings: NotificationSettings;
  updateSettings: (partial: Partial<NotificationSettings>) => void;
  filter: NotificationFilter;
  setFilter: (filter: NotificationFilter) => void;
  registerActiveTask: (itemId: string, taskId: string) => void;
  unregisterActiveTask: (itemId: string) => void;
  acquirePollSlot: () => boolean;
  releasePollSlot: () => void;
  connectionState: ConnectionState;
  onSyncEvent: (callback: (eventType: string) => void) => () => void;
  pollingFailed: boolean;
}

const STORAGE_KEY = 'repoharbor:notifications';
const SETTINGS_STORAGE_KEY = 'repoharbor:notification-settings';
const MAX_STORED = 50;
const DEBOUNCE_MS = 500;
const SSE_URL = '/api/events/stream';
const ACTIVE_TASKS_KEY = 'repoharbor:active-task-ids';
const REST_POLL_INTERVAL_MS = 3000;
const TERMINAL_STATES = ['success', 'failed', 'cancelled', 'interrupted'];

const SSE_EVENT_TYPES: string[] = [
  'sync_started', 'sync_completed', 'sync_failed', 'sync_partial',
  'auth_failed', 'disk_warning', 'dock_created', 'dock_deleted',
  'quota_exceeded', 'system_update', 'service_pausing',
];

const MAX_CONCURRENT_POLLS = 4;

const defaultSettings: NotificationSettings = {
  showSyncEvents: true,
  showDiskWarnings: true,
  showAuthEvents: true,
  emailDigest: false,
};

const severityMap: Record<NotificationType, NotificationSeverity> = {
  sync_completed: 'success',
  dock_created: 'success',
  sync_failed: 'error',
  auth_failed: 'error',
  disk_warning: 'error',
  quota_exceeded: 'error',
  sync_started: 'info',
  dock_deleted: 'info',
  system_update: 'info',
  sync_partial: 'warning',
};

const actionMap: Partial<Record<NotificationType, { label: string; route: string }>> = {
  sync_failed: { label: 'View Details', route: '/tasks' },
  sync_partial: { label: 'View Details', route: '/tasks' },
  auth_failed: { label: 'Check Credentials', route: '/settings' },
  disk_warning: { label: 'View Storage', route: '/storage' },
  quota_exceeded: { label: 'View Storage', route: '/storage' },
};

function getSeverity(type: NotificationType): NotificationSeverity {
  return severityMap[type];
}

function loadFromStorage(): Notification[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_STORED);
  } catch (e) {
    logger.warn('notification: load from storage failed:', e);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e2) {
      logger.warn('notification: storage cleanup failed:', e2);
    }
    return [];
  }
}

function saveToStorage(notifications: Notification[]): void {
  try {
    const data = JSON.stringify(notifications.slice(0, MAX_STORED));
    localStorage.setItem(STORAGE_KEY, data);
  } catch (e) {
    logger.warn('notification: save to storage failed:', e);
  }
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

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(defaultSettings);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pollingFailed, setPollingFailed] = useState(false);
  const lastPollFailTime = useRef<number>(0);
  const activeTaskIds = useRef<Map<string, string>>(new Map());
  const pollTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const pollSlotCount = useRef(0);
  const syncEventCallbacks = useRef<Set<(eventType: string) => void>>(new Set());

  useEffect(() => {
    const stored = loadFromStorage();
    if (stored.length > 0) {
      setNotifications(stored);
    }
    const storedSettings = loadSettingsFromStorage();
    setNotificationSettings(storedSettings);
    api.getSettings().then(s => {
      setNotificationSettings({
        showSyncEvents: s.notif_sync_events ?? storedSettings.showSyncEvents,
        showDiskWarnings: s.notif_disk_warnings ?? storedSettings.showDiskWarnings,
        showAuthEvents: s.notif_auth_events ?? storedSettings.showAuthEvents,
        emailDigest: s.notif_email_digest ?? storedSettings.emailDigest,
      });
    }).catch((e) => { logger.warn('notification: settings fetch failed:', e); });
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

    return () => {
      pollTimers.current.forEach(timer => clearInterval(timer));
      pollTimers.current.clear();
    };
  }, []);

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
        notif_email_digest: notificationSettings.emailDigest,
      }).catch((e) => { logger.warn('notification: settings update failed:', e); });
    }, DEBOUNCE_MS);
    return () => {
      if (settingsSaveTimer.current) {
        clearTimeout(settingsSaveTimer.current);
      }
    };
  }, [notificationSettings]);

  useEffect(() => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
    }
    saveTimer.current = setTimeout(() => {
      saveToStorage(notifications);
    }, DEBOUNCE_MS);
    return () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
      }
    };
  }, [notifications]);

  const addNotification = useCallback(
    (n: Omit<Notification, 'id' | 'timestamp' | 'read' | 'severity'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const severity = getSeverity(n.type);
      setNotifications(prev =>
        [{ ...n, id, severity, timestamp: new Date().toISOString(), read: false }, ...prev].slice(0, MAX_STORED)
      );
    },
    []
  );

  const markAsRead = useCallback((id: string) => {
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
  }, []);

  const markAllAsRead = useCallback(() => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  }, []);

  const clearAll = useCallback(() => setNotifications([]), []);

  const dismissNotification = useCallback((id: string) => {
    setNotifications(prev => prev.filter(n => n.id !== id));
  }, []);

  const updateSettings = useCallback((partial: Partial<NotificationSettings>) => {
    setNotificationSettings(prev => ({ ...prev, ...partial }));
  }, []);

  const persistActiveTasks = useCallback(() => {
    try {
      const ids = [...activeTaskIds.current.values()];
      if (ids.length > 0) {
        sessionStorage.setItem(ACTIVE_TASKS_KEY, JSON.stringify(ids));
      } else {
        sessionStorage.removeItem(ACTIVE_TASKS_KEY);
      }
    } catch {
      // graceful degradation
    }
  }, []);

  const registerActiveTask = useCallback((itemId: string, taskId: string) => {
    activeTaskIds.current.set(itemId, taskId);
    persistActiveTasks();
  }, [persistActiveTasks]);

  const unregisterActiveTask = useCallback((itemId: string) => {
    const taskId = activeTaskIds.current.get(itemId);
    activeTaskIds.current.delete(itemId);
    const timer = pollTimers.current.get(itemId);
    if (timer) {
      clearInterval(timer);
      pollTimers.current.delete(itemId);
    }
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
      addNotification({
        type,
        title,
        message,
        actionLabel: action?.label,
        actionRoute: action?.route,
      });
    },
    [addNotification]
  );

  const unreadCount = notifications.filter(n => !n.read).length;

  const handleSseMessage = useCallback((data: unknown) => {
    try {
      const event = data as { type: string; data: any };
      if (event.type && event.data) {
        if (pollingFailed) {
          setPollingFailed(false);
          window.dispatchEvent(new CustomEvent('repoharbor-toast', {
            detail: { message: 'pollingRecovered', type: 'success', i18n: true },
          }));
        }
        const nType = event.type as NotificationType;
        if (severityMap[nType]) {
          createNotification(
            nType,
            event.data.item_name || event.data.dock_name || event.data.path || 'System',
            event.data.error || event.data.message || event.type
          );
        }
        if (event.type === 'sync_completed' || event.type === 'sync_failed' || event.type === 'sync_partial') {
          syncEventCallbacks.current.forEach(cb => cb(event.type));
        }
      }
    } catch (e) {
      logger.error('notification: sse message parse failed:', e);
    }
  }, [createNotification, pollingFailed]);

  const onSyncEvent = useCallback((callback: (eventType: string) => void) => {
    syncEventCallbacks.current.add(callback);
    return () => { syncEventCallbacks.current.delete(callback); };
  }, []);

  const { connectionState } = useSseReconnect(SSE_URL, handleSseMessage, SSE_EVENT_TYPES);

  return (
    <NotificationContext.Provider value={{
      notifications, unreadCount, addNotification, createNotification,
      dismissNotification, markAsRead, markAllAsRead, clearAll,
      notificationSettings, updateSettings, filter, setFilter,
      registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot, connectionState,
      onSyncEvent, pollingFailed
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