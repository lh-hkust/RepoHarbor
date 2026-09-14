import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ColorModeProvider, useColorMode } from '../context/ColorModeContext';
import { renderWithTheme } from '../test-utils';
import { api } from '../api';

vi.mock('../api', () => ({
  api: { updateSettings: vi.fn().mockResolvedValue({}) },
}));

function createWrapper() {
  return ({ children }: { children: ReactNode }) => (
    <ColorModeProvider>{children}</ColorModeProvider>
  );
}

function mockMatchMedia(prefersLight: boolean) {
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('light') ? prefersLight : !prefersLight,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('matchMedia', matchMediaMock);
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-font-size');
});

beforeEach(() => {
  mockMatchMedia(false);
});

describe('ColorModeContext', () => {
  it('should default to dark when prefers-color-scheme is dark', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.colorMode).toBe('dark');
  });

  it('should default to light when prefers-color-scheme is light', () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.colorMode).toBe('light');
  });

  it('should toggle colorMode from dark to light', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.colorMode).toBe('dark');
    act(() => {
      result.current.toggleColorMode();
    });
    expect(result.current.colorMode).toBe('light');
  });

  it('should toggle colorMode from light to dark', () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.colorMode).toBe('light');
    act(() => {
      result.current.toggleColorMode();
    });
    expect(result.current.colorMode).toBe('dark');
  });

  it('should set colorMode to light via setColorMode', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.colorMode).toBe('dark');
    act(() => {
      result.current.setColorMode('light');
    });
    expect(result.current.colorMode).toBe('light');
  });

  it('should set fontSize to large via setFontSize', () => {
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(result.current.fontSize).toBe('base');
    act(() => {
      result.current.setFontSize('large');
    });
    expect(result.current.fontSize).toBe('large');
  });

  it('should throw error when useColorMode is used outside ColorModeProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => {
      renderHook(() => useColorMode());
    }).toThrow('useColorMode must be used within ColorModeProvider');
    spy.mockRestore();
  });

  it('should set data-theme attribute on document.documentElement to match colorMode', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    act(() => {
      result.current.setColorMode('light');
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('should set data-font-size attribute on document.documentElement to match fontSize', () => {
    const { result } = renderHook(() => useColorMode(), {
      wrapper: createWrapper(),
    });
    expect(document.documentElement.getAttribute('data-font-size')).toBe('base');
    act(() => {
      result.current.setFontSize('large');
    });
    expect(document.documentElement.getAttribute('data-font-size')).toBe('large');
  });

  it('should call api.updateSettings when toggleColorMode is invoked', () => {
    mockMatchMedia(false);
    function TestComponent() {
      const { toggleColorMode } = useColorMode();
      return <button onClick={toggleColorMode}>toggle</button>;
    }
    const { getByText } = renderWithTheme(<TestComponent />);
    act(() => {
      getByText('toggle').click();
    });
    expect(api.updateSettings).toHaveBeenCalledWith({ theme: 'light' });
  });

  it('should call api.updateSettings with font_size when setFontSize is invoked', () => {
    vi.mocked(api.updateSettings).mockClear();
    function TestComponent() {
      const { setFontSize } = useColorMode();
      return <button onClick={() => setFontSize('large')}>set-font-size</button>;
    }
    const { getByText } = renderWithTheme(<TestComponent />);
    act(() => {
      getByText('set-font-size').click();
    });
    expect(api.updateSettings).toHaveBeenCalledWith({ font_size: 'large' });
  });
});
