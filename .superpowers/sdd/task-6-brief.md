### Task 6: 前端 — i18n 与 Mismatch 决策 UI

**Files:**
- Modify: `frontend/src/i18n.ts`
- Modify: `frontend/src/components/RepositoryView.tsx`

**Interfaces:**
- Consumes: `ChecksumMismatch`, `ChecksumAction`, `TaskEvent.checksum_mismatches` from Task 5
- Produces: Mismatch warning display and decision modal in RepositoryView

- [ ] **Step 1: Add i18n keys for checksum mismatch**

In `frontend/src/i18n.ts`, add to the `en` object and `zh` object:

English:
```typescript
checksumMismatch: 'Checksum Mismatch',
checksumMismatchWarning: 'The following files have checksum mismatches. Choose how to proceed:',
overwriteFiles: 'Overwrite',
overwriteFilesHint: 'Replace local files with new versions',
keepExisting: 'Keep Existing',
keepExistingHint: 'Keep local files, only sync non-mismatched files',
skipMismatched: 'Skip Mismatched',
skipMismatchedHint: 'Skip mismatched files, keep old versions',
oldChecksum: 'Old Checksum',
newChecksum: 'New Checksum',
```

Chinese:
```typescript
checksumMismatch: '校验和不匹配',
checksumMismatchWarning: '以下文件的校验和发生变化，请选择处理方式：',
overwriteFiles: '覆盖',
overwriteFilesHint: '用新文件替换本地文件',
keepExisting: '保留现有',
keepExistingHint: '保留本地文件，仅同步未变化的文件',
skipMismatched: '跳过不匹配',
skipMismatchedHint: '跳过不匹配的文件，保留旧版本',
oldChecksum: '旧校验和',
newChecksum: '新校验和',
```

- [ ] **Step 2: Add mismatch decision UI to RepositoryView**

In `frontend/src/components/RepositoryView.tsx`, add state for the checksum mismatch modal:

```typescript
const [checksumMismatches, setChecksumMismatches] = useState<import('../domain').ChecksumMismatch[] | null>(null);
const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
```

- [ ] **Step 3: Update handleSync for release items to handle mismatches**

In `RepositoryView.tsx`, update the release sync branch in `handleSync`. After receiving the `task_completed` event with `checksum_mismatches`, show the decision modal.

- [ ] **Step 4: Add the mismatch decision modal rendering**

Before the closing `</>` of the return statement, add a modal that:
- Shows a table of mismatched files (path, old checksum, new checksum)
- Has 3 action buttons: Overwrite, Keep Existing, Skip Mismatched
- Each button calls `api.syncReleases(itemId, action)` with the chosen action
- Has a Cancel button to dismiss

- [ ] **Step 5: Verify frontend builds**

Run: `cd frontend && npm run build 2>&1 | Select-Object -Last 10`
Expected: Build succeeds

- [ ] **Step 6: Commit**

```bash
git add frontend/src/i18n.ts frontend/src/components/RepositoryView.tsx
git commit -m "feat: add checksum mismatch decision UI with i18n support"
```
