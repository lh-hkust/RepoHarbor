import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';

function mockMatchMedia(prefersLight: boolean = false) {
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
});

beforeEach(() => {
  mockMatchMedia(false);
});

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 25 }),
  },
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => {
      const map: Record<string, string> = {
        taskHistory: 'Task History',
        allStatuses: 'All statuses',
        allErrorCategories: 'All error categories',
        noTasks: 'No sync tasks yet',
        prevPage: 'Previous',
        nextPage: 'Next',
        pageInfo: 'Page {current}/{total}',
        retry: 'Retry',
        manual: 'Manual',
        statusSuccess: 'Success',
        statusFailed: 'Failed',
        statusRunning: 'Running',
        statusPending: 'Pending',
        statusCancelled: 'Cancelled',
        statusInterrupted: 'Interrupted',
        repoName: 'Repository',
        source: 'Source',
        fileChanges: 'File Changes',
        error: 'Error',
        config: 'Config',
        startedAt: 'Started',
      };
      return map[key] || key;
    },
  }),
}));

import { TaskHistoryView } from '../components/TaskHistoryView';

describe('TaskHistoryView', () => {
  it('renders without crashing', async () => {
    renderWithTheme(<TaskHistoryView />);
    const matches = await screen.findAllByText(/Previous|上一页|Page|页/);
    expect(matches.length).toBeGreaterThan(0);
  });
});
