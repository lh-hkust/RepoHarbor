import { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { api } from '../api';
import { getTranslator } from '../i18n';
import type { Lang, TranslationKey } from '../i18n';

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
}

const STORAGE_KEY = 'repoharbor:notifications';
const SETTINGS_STORAGE_KEY = 'repoharbor:notification-settings';
const MAX_STORED = 50;
const DEBOUNCE_MS = 500;
const SSE_URL = '/api/events/stream';

const defaultSettings: NotificationSettings = {
  showSyncEvents: true,
  showDiskWarnings: true,
  showAuthEvents: true,
  emailDigest: false,
};

const severityMap: Record<NotificationType, NotificationSeverity> = {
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
    const saved = localStorage.getItem('lang');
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
  disk_warning: { labelKey: 'notifActionViewStorage', route: '/storage' },
  quota_exceeded: { labelKey: 'notifActionViewStorage', route: '/storage' },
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
    console.error('notification load from storage failed:', e);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (e2) {
      console.error('notification storage cleanup failed:', e2);
    }
    return [];
  }
}

function saveToStorage(notifications: Notification[]): void {
  try {
    const data = JSON.stringify(notifications.slice(0, MAX_STORED));
    localStorage.setItem(STORAGE_KEY, data);
  } catch (e) {
    console.error('notification save to storage failed:', e);
  }
}

function loadSettingsFromStorage(): NotificationSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaultSettings;
    const parsed = JSON.parse(raw);
    return { ...defaultSettings, ...parsed };
  } catch (e) {
    console.error('notification settings load from storage failed:', e);
    try {
      localStorage.removeItem(SETTINGS_STORAGE_KEY);
    } catch (e2) {
      console.error('notification settings storage cleanup failed:', e2);
    }
    return defaultSettings;
  }
}

function saveSettingsToStorage(settings: NotificationSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error('notification settings save to storage failed:', e);
  }
}

const NotificationContext = createContext<NotificationContextValue | null>(null);

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(defaultSettings);
  const [filter, setFilter] = useState<NotificationFilter>('all');
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settingsSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
    }).catch((e) => { console.error('notification settings fetch failed:', e); });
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
      }).catch((e) => { console.error('notification settings update failed:', e); });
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

  const unreadCount = notifications.filter(n => !n.read).length;

  useEffect(() => {
    const es = new EventSource(SSE_URL);
    const handleEvent = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        const nType = e.type as NotificationType;
        if (severityMap[nType]) {
          createNotification(
            nType,
            data.item_name || data.dock_name || data.path || data.repository || 'System',
            data.error || data.message || nType
          );
        }
      } catch (err) {
        console.error('SSE message parse failed:', err);
      }
    };
    const eventTypes: NotificationType[] = [
      'sync_started', 'sync_completed', 'sync_failed', 'sync_partial',
      'auth_failed', 'disk_warning', 'dock_created', 'dock_deleted',
      'quota_exceeded', 'release_found', 'release_updated', 'system_update',
    ];
    eventTypes.forEach(type => es.addEventListener(type, handleEvent));
    es.onerror = () => {
      // EventSource auto-reconnects; do not close
    };
    return () => {
      eventTypes.forEach(type => es.removeEventListener(type, handleEvent));
      es.close();
    };
  }, [createNotification]);

  return (
    <NotificationContext.Provider value={{ notifications, unreadCount, addNotification, createNotification, dismissNotification, markAsRead, markAllAsRead, clearAll, notificationSettings, updateSettings, filter, setFilter }}>
      {children}
    </NotificationContext.Provider>
  );
}

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  if (!ctx) throw new Error('useNotifications must be used within NotificationProvider');
  return ctx;
}
