import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { ConfigProvider } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import { api } from '../api';

const testTheme = createAppTheme('dark', 'base');

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({}),
    listDocks: vi.fn().mockResolvedValue([]),
    listRepositories: vi.fn().mockResolvedValue([]),
    listSyncItems: vi.fn().mockResolvedValue([]),
    listSyncTasks: vi.fn().mockResolvedValue([]),
    getSchedulerStatus: vi.fn().mockResolvedValue(null),
  },
}));

function createWrapper() {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <ConfigProvider>{children}</ConfigProvider>
  );
  Wrapper.displayName = 'Wrapper';
  return Wrapper;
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
  vi.clearAllMocks();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-font-size');
  try { localStorage.clear(); } catch { /* ignore */ }
});

beforeEach(() => {
  mockMatchMedia(false);
  vi.mocked(api.getSettings).mockResolvedValue({} as never);
  vi.mocked(api.updateSettings).mockClear();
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

  it('should throw error when useColorMode is used outside ConfigProvider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => {
      renderHook(() => useColorMode());
    }).toThrow('useConfig must be used within ConfigProvider');
    spy.mockRestore();
  });

  it('should call api.updateSettings when toggleColorMode is invoked', async () => {
    mockMatchMedia(false);
    function TestComponent() {
      const { toggleColorMode } = useColorMode();
      return <button onClick={toggleColorMode}>toggle</button>;
    }
    const { getByText } = render(
      <ThemeProvider theme={testTheme}>
        <ConfigProvider>
          <TestComponent />
        </ConfigProvider>
      </ThemeProvider>
    );
    await act(async () => {
      getByText('toggle').click();
    });
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ theme: 'light' }));
  });

  it('should call api.updateSettings with font_size when setFontSize is invoked', async () => {
    vi.mocked(api.updateSettings).mockClear();
    function TestComponent() {
      const { setFontSize } = useColorMode();
      return <button onClick={() => setFontSize('large')}>set-font-size</button>;
    }
    const { getByText } = render(
      <ThemeProvider theme={testTheme}>
        <ConfigProvider>
          <TestComponent />
        </ConfigProvider>
      </ThemeProvider>
    );
    await act(async () => {
      getByText('set-font-size').click();
    });
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith({ font_size: 'large' }));
  });
});