import { describe, it, expect, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DndContext } from '@dnd-kit/core';
import { Table, TableBody } from '@mui/material';
import { translations } from '../i18n';
import { RepoRow } from '../components/RepoRow';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { createMockConfig } from '../__mocks__/config';
import { renderWithTheme } from '../test-utils';
import type { RepositoryListItem } from '../domain';

const repo: RepositoryListItem = {
  id: 'repo-1',
  url: 'https://github.com/octocat/hello-world',
  protocol: 'https',
  platform: 'github',
  owner: 'octocat',
  repo: 'hello-world',
  repo_created_at: null,
  repo_updated_at: null,
  created_at: '',
  total_size: 1024,
  sync_item_count: 2,
  dock_names: ['Default'],
  aggregated_status: 'synced',
  has_dirty_items: false,
  all_paused: false,
  has_active_tasks: false,
};

/** The real context value with English strings, so the tooltip reads as shipped. */
function configValue(): ConfigState {
  return {
    ...createMockConfig(),
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshSyncTasks: vi.fn().mockResolvedValue(undefined),
    refreshScheduler: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
    startupError: null,
    retryStartup: vi.fn().mockResolvedValue(undefined),
    setLang: vi.fn(),
    t: (key) => translations.en[key],
    resolvedLang: 'en',
    setColorMode: vi.fn(),
    setFontSize: vi.fn(),
    toggleColorMode: vi.fn(),
    customColors: null,
    setCustomColors: vi.fn(),
    clearCustomColors: vi.fn(),
    useDockBar: false,
    setUseDockBar: vi.fn(),
    dockBarPromptShown: false,
    setDockBarPromptShown: vi.fn(),
  };
}

function renderDraggableRepoRow() {
  return renderWithTheme(
    <ConfigContext.Provider value={configValue()}>
      <MemoryRouter>
        <DndContext>
          <Table>
            <TableBody>
              <RepoRow
                repo={repo}
                onOpenDrawer={vi.fn()}
                onAction={vi.fn()}
                hasActiveTasks={false}
                isPaused={false}
                draggable
              />
            </TableBody>
          </Table>
        </DndContext>
      </MemoryRouter>
    </ConfigContext.Provider>,
  );
}

describe('RepoRow drag handle tooltip (US-23)', () => {
  it('describes moving sync items to a dock instead of sorting', async () => {
    const user = userEvent.setup();
    const { container } = renderDraggableRepoRow();
    const handle = container.querySelector('[aria-roledescription="draggable"]');

    expect(handle).not.toBeNull();
    await user.hover(handle as Element);

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Drag the repository onto a dock icon to move its sync items',
    );
  });

  it('does not render the handle when the row is not draggable', () => {
    const { container } = renderWithTheme(
      <ConfigContext.Provider value={configValue()}>
        <MemoryRouter>
          <DndContext>
            <Table>
              <TableBody>
                <RepoRow repo={repo} onOpenDrawer={vi.fn()} onAction={vi.fn()} hasActiveTasks={false} isPaused={false} />
              </TableBody>
            </Table>
          </DndContext>
        </MemoryRouter>
      </ConfigContext.Provider>,
    );
    expect(container.querySelector('[aria-roledescription="draggable"]')).toBeNull();
  });
});

describe('Dock drop copy (T18)', () => {
  it('gives the drag handle migration semantics in both languages', () => {
    expect(translations.en.dragHandleTooltip).toMatch(/dock icon/i);
    expect(translations.en.dragHandleTooltip).toMatch(/sync items/i);
    expect(translations.en.dragHandleTooltip).not.toMatch(/sort/i);
    expect(translations.zh.dragHandleTooltip).toBe('拖拽仓库到渡口图标，迁移其同步项');
    expect(translations.zh.dragHandleTooltip).not.toMatch(/排序/);
  });

  it('names the lasting effect of the one-time prompt and its button', () => {
    expect(translations.en.tryDockBarAction).toBe('Always show');
    expect(translations.zh.tryDockBarAction).toBe('常驻显示');
    expect(translations.en.tryDockBarHint).toMatch(/stay visible/i);
    expect(translations.zh.tryDockBarHint).toMatch(/常驻显示/);
    // The prompt also says where the setting lives.
    expect(translations.en.tryDockBarHint).toMatch(/settings/i);
    expect(translations.zh.tryDockBarHint).toMatch(/设置/);
  });

  it('defines every drop-feedback key in both languages', () => {
    const keys = [
      'dockBarMigratingHint',
      'dockBarPinAction',
      'dockBarPinnedToast',
      'dockDropMissedToast',
      'dockDropBlockedToast',
      'dockDropRecoverAction',
      'dockDropGoToDockAction',
      'dockDropViewItemsAction',
    ] as const;
    for (const key of keys) {
      expect(translations.en[key]).toBeTruthy();
      expect(translations.zh[key]).toBeTruthy();
    }
    expect(translations.en.dockDropRecoverAction).toBe('Go to recovery');
    expect(translations.zh.dockDropRecoverAction).toBe('去恢复');
    expect(translations.zh.dockDropGoToDockAction).toBe('前往渡口');
    expect(translations.zh.dockDropViewItemsAction).toBe('查看同步项');
  });
});
