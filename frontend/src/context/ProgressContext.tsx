import { createContext, useContext, useState, useRef, useCallback } from 'react';
import type { ReactNode, Dispatch, SetStateAction, MutableRefObject } from 'react';
import type { TaskEvent } from '../domain';

export interface SyncProgressEntry {
  phase: string;
  current: number;
  total: number;
  dock_id?: string;
  item_id?: string;
}

interface ProgressContextValue {
  taskProgress: Map<string, TaskEvent>;
  setTaskProgress: Dispatch<SetStateAction<Map<string, TaskEvent>>>;
  activeTaskIds: Map<string, string>;
  setActiveTaskIds: Dispatch<SetStateAction<Map<string, string>>>;
  eventSourceRefs: MutableRefObject<Map<string, () => void>>;
  globalSyncProgress: Map<string, SyncProgressEntry>;
  setGlobalSyncProgress: Dispatch<SetStateAction<Map<string, SyncProgressEntry>>>;
  cleanupAllEventSources: () => void;
}

const ProgressContext = createContext<ProgressContextValue | null>(null);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, () => void>>(new Map());
  const [globalSyncProgress, setGlobalSyncProgress] = useState<Map<string, SyncProgressEntry>>(new Map());

  const cleanupAllEventSources = useCallback(() => {
    eventSourceRefs.current.forEach(es => es());
    eventSourceRefs.current.clear();
    setActiveTaskIds(new Map());
    setTaskProgress(new Map());
  }, []);

  return (
    <ProgressContext.Provider value={{
      taskProgress,
      setTaskProgress,
      activeTaskIds,
      setActiveTaskIds,
      eventSourceRefs,
      globalSyncProgress,
      setGlobalSyncProgress,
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
