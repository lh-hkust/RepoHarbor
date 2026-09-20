import { useEffect, useRef } from 'react';
import type { NavigateFunction } from 'react-router-dom';

const SEQUENCE_TIMEOUT = 800;

const NAVIGATION_SHORTCUTS: Record<string, string> = {
  d: '/dashboard',
  s: '/storage-stats',
  r: '/repositories',
  i: '/sync-items',
  t: '/tasks',
  c: '/settings',
  k: '/docks',
};

function isTypingInInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function useKeyboardShortcuts(navigate: NavigateFunction): void {
  const lastKeyRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingInInput(e.target)) return;

      if (e.key === 'Escape') {
        window.dispatchEvent(new CustomEvent('close-dialogs'));
        lastKeyRef.current = null;
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        return;
      }

      if (e.key === '?') {
        window.dispatchEvent(new CustomEvent('toggle-shortcuts-help'));
        lastKeyRef.current = null;
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        return;
      }

      const key = e.key.toLowerCase();

      if (lastKeyRef.current === 'g' && key in NAVIGATION_SHORTCUTS) {
        e.preventDefault();
        navigate(NAVIGATION_SHORTCUTS[key]);
        lastKeyRef.current = null;
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }
        return;
      }

      if (key === 'g') {
        lastKeyRef.current = 'g';
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
          lastKeyRef.current = null;
        }, SEQUENCE_TIMEOUT);
        return;
      }

      lastKeyRef.current = null;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [navigate]);
}
