### Task 5: 前端 — 类型定义与 API 适配

**Files:**
- Modify: `frontend/src/domain.ts`
- Modify: `frontend/src/api.ts`

**Interfaces:**
- Consumes: Backend API contract (checksum_mismatches in SSE events, checksum_action param)
- Produces: `ChecksumMismatch` type, `ChecksumAction` type, updated `TaskEvent`, updated `api.syncReleases`

- [ ] **Step 1: Add ChecksumMismatch and ChecksumAction types to domain.ts**

In `frontend/src/domain.ts`, add after the `GitHubRelease` interface (after line 109):

```typescript
export interface ChecksumMismatch {
  path: string;
  old_checksum: string;
  new_checksum: string;
}

export type ChecksumAction = 'overwrite' | 'keep_existing' | 'skip_mismatched';
```

- [ ] **Step 2: Add checksum_mismatches to TaskEvent**

In `frontend/src/domain.ts`, update the `TaskEvent` interface (around line 90-105):

```typescript
export interface TaskEvent {
  type: 'phase_change' | 'task_completed';
  task_id: string;
  phase?: TaskPhase;
  current?: number;
  total?: number;
  status?: string;
  duration_secs?: number;
  files_added?: number;
  files_modified?: number;
  files_deleted?: number;
  error?: string;
  category?: string;
  preview_id?: string;
  preview?: any;
  checksum_mismatches?: ChecksumMismatch[];
}
```

- [ ] **Step 3: Update api.ts syncReleases to accept checksumAction**

In `frontend/src/api.ts`, update the `syncReleases` method (line 99-100):

```typescript
syncReleases: (itemId: string, checksumAction?: ChecksumAction) =>
  req<TaskSubmitResponse>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId, checksum_action: checksumAction || undefined }) }),
```

Add the import:

```typescript
import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  TaskSubmitResponse, TaskEvent, DirEntry, ValidateResponse,
  GitHubRelease, SchedulerStatus, TaskListResponse, LogsStats,
  ChecksumMismatch, ChecksumAction,
} from './domain';
```

- [ ] **Step 4: Verify frontend builds**

Run: `cd frontend && npm run build 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [ ] **Step 5: Commit**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add ChecksumMismatch types and API adaptation for checksum_action"
```
