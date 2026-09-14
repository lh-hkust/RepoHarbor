import { describe, it, expect } from 'vitest';
import type { SyncTask, RuntimeConfigSnapshot } from '../domain';

describe('SyncTask interface', () => {
  it('has source, repo_name, and runtime_config_snapshot fields', () => {
    const task: SyncTask = {
      id: 't1', sync_item_id: 'i1', dock_id: null,
      status: 'success', commit: null,
      files_added: 0, files_modified: 0, files_deleted: 0,
      error_message: null, error_category: null,
      started_at: '2026-01-01T00:00:00Z', finished_at: null, created_at: '2026-01-01T00:00:00Z',
      source: 'manual',
      repo_name: 'owner/repo',
      runtime_config_snapshot: null,
    };
    expect(task.source).toBe('manual');
    expect(task.repo_name).toBe('owner/repo');
    expect(task.runtime_config_snapshot).toBeNull();
  });
});

describe('RuntimeConfigSnapshot interface', () => {
  it('has all expected optional fields', () => {
    const snapshot: RuntimeConfigSnapshot = {
      root_path: '/data',
      naming_strategy: 'flat',
    };
    expect(snapshot.root_path).toBe('/data');
    expect(snapshot.default_proxy).toBeUndefined();
    expect(snapshot.item_type).toBeUndefined();
  });
});
