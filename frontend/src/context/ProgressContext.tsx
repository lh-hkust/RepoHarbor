import { createContext, useContext, useState, useRef, useCallback } from 'react';
import type { ReactNode } from 'react';
import type { TaskEvent } from '../domain';

interface ProgressContextValue {
  taskProgress: Map<string, TaskEvent>;
  activeTaskIds: Map<string, string>;
  setEventSource: (itemId: string, cleanup: () => void) => void;
  removeEventSource: (itemId: string) => void;
  getEventSource: (itemId: string) => (() => void) | undefined;
  hasEventSource: (itemId: string) => boolean;
  setPollInterval: (itemId: string, interval: ReturnType<typeof setInterval>) => void;
  removePollInterval: (itemId: string) => void;
  getPollInterval: (itemId: string) => ReturnType<typeof setInterval> | undefined;
  updateTaskProgress: (itemId: string, event: TaskEvent) => void;
  removeTaskProgress: (itemId: string) => void;
  setActiveTask: (itemId: string, taskId: string) => void;
  removeActiveTask: (itemId: string) => void;
  isItemActive: (itemId: string) => boolean;
  /** Task currently tracked for the item, read synchronously (no stale closure). */
  getActiveTaskId: (itemId: string) => string | undefined;
  cleanupAllEventSources: () => void;
}

const ProgressContext = createContext<ProgressContextValue | null>(null);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, () => void>>(new Map());
  const activeTaskIdsRef = useRef<Map<string, string>>(new Map());
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());

  const updateTaskProgress = useCallback((itemId: string, event: TaskEvent) => {
    setTaskProgress(prev => { const m = new Map(prev); m.set(itemId, event); return m; });
  }, []);

  const removeTaskProgress = useCallback((itemId: string) => {
    setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
  }, []);

  const setActiveTask = useCallback((itemId: string, taskId: string) => {
    activeTaskIdsRef.current.set(itemId, taskId);
    setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, taskId); return m; });
  }, []);

  const removeActiveTask = useCallback((itemId: string) => {
    activeTaskIdsRef.current.delete(itemId);
    setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
  }, []);

  const isItemActive = useCallback((itemId: string) => {
    return activeTaskIdsRef.current.has(itemId);
  }, []);

  const getActiveTaskId = useCallback((itemId: string) => {
    return activeTaskIdsRef.current.get(itemId);
  }, []);

  const setEventSource = useCallback((itemId: string, cleanup: () => void) => {
    eventSourceRefs.current.set(itemId, cleanup);
  }, []);

  const removeEventSource = useCallback((itemId: string) => {
    eventSourceRefs.current.delete(itemId);
  }, []);

  const getEventSource = useCallback((itemId: string) => {
    return eventSourceRefs.current.get(itemId);
  }, []);

  const hasEventSource = useCallback((itemId: string) => {
    return eventSourceRefs.current.has(itemId);
  }, []);

  const setPollInterval = useCallback((itemId: string, interval: ReturnType<typeof setInterval>) => {
    pollIntervalRef.current.set(itemId, interval);
  }, []);

  const removePollInterval = useCallback((itemId: string) => {
    pollIntervalRef.current.delete(itemId);
  }, []);

  const getPollInterval = useCallback((itemId: string) => {
    return pollIntervalRef.current.get(itemId);
  }, []);

  const cleanupAllEventSources = useCallback(() => {
    eventSourceRefs.current.forEach(es => es());
    eventSourceRefs.current.clear();
    pollIntervalRef.current.forEach(interval => clearInterval(interval));
    pollIntervalRef.current.clear();
    activeTaskIdsRef.current.clear();
    setActiveTaskIds(new Map());
    setTaskProgress(new Map());
  }, []);

  return (
    <ProgressContext.Provider value={{
      taskProgress,
      activeTaskIds,
      setEventSource,
      removeEventSource,
      getEventSource,
      hasEventSource,
      setPollInterval,
      removePollInterval,
      getPollInterval,
      updateTaskProgress,
      removeTaskProgress,
      setActiveTask,
      removeActiveTask,
      isItemActive,
      getActiveTaskId,
      cleanupAllEventSources,
    }}>
      {children}
    </ProgressContext.Provider>
  );
}

export function useProgress() {
  const ctx = useContext(ProgressContext);
  if (!ctx) throw new Error('useProgress must be used within ProgressProvider');
  return ctx;
}
