import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../api', () => ({
  api: {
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
    render(<TaskHistoryView />);
    const matches = await screen.findAllByText(/Previous|上一页|Page|页/);
    expect(matches.length).toBeGreaterThan(0);
  });
});
