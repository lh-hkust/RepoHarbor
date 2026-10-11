import { createContext, useContext, useState, useRef, useCallback } from 'react';
import type { ReactNode, MutableRefObject } from 'react';
import type { TaskEvent } from '../domain';

interface ProgressContextValue {
  taskProgress: Map<string, TaskEvent>;
  activeTaskIds: Map<string, string>;
  eventSourceRefs: MutableRefObject<Map<string, () => void>>;
  updateTaskProgress: (itemId: string, event: TaskEvent) => void;
  removeTaskProgress: (itemId: string) => void;
  setActiveTask: (itemId: string, taskId: string) => void;
  removeActiveTask: (itemId: string) => void;
  isItemActive: (itemId: string) => boolean;
  cleanupAllEventSources: () => void;
}

const ProgressContext = createContext<ProgressContextValue | null>(null);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, () => void>>(new Map());
  const activeTaskIdsRef = useRef<Map<string, string>>(new Map());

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

  const cleanupAllEventSources = useCallback(() => {
    eventSourceRefs.current.forEach(es => es());
    eventSourceRefs.current.clear();
    activeTaskIdsRef.current.clear();
    setActiveTaskIds(new Map());
    setTaskProgress(new Map());
  }, []);

  return (
    <ProgressContext.Provider value={{
      taskProgress,
      activeTaskIds,
      eventSourceRefs,
      updateTaskProgress,
      removeTaskProgress,
      setActiveTask,
      removeActiveTask,
      isItemActive,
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