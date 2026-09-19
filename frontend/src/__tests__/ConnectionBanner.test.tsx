import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import { ConnectionBanner } from '../components/ConnectionBanner';

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ConnectionBanner', () => {
  it('does not render when connected', () => {
    renderWithTheme(<ConnectionBanner state="connected" onRetry={() => {}} />);
    expect(screen.queryByText(/正在重新连接/)).not.toBeInTheDocument();
  });

  it('renders yellow banner when reconnecting', () => {
    renderWithTheme(<ConnectionBanner state="reconnecting" onRetry={() => {}} />);
    expect(screen.getByText(/正在重新连接/)).toBeInTheDocument();
  });

  it('renders red banner with retry button when lost', () => {
    renderWithTheme(<ConnectionBanner state="lost" onRetry={() => {}} />);
    expect(screen.getByText(/服务不可用/)).toBeInTheDocument();
    expect(screen.getByText(/立即重试/)).toBeInTheDocument();
  });

  it('calls onRetry when retry button clicked', () => {
    const onRetry = vi.fn();
    renderWithTheme(<ConnectionBanner state="lost" onRetry={onRetry} />);
    screen.getByText(/立即重试/).click();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
