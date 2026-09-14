# Task 3 Report: 创建兼容层 mui-bridge.css

## Task Status: DONE

## What was created

1. **`frontend/src/styles/mui-bridge.css`** — CSS 兼容层文件，将原有 CSS 变量映射到 MUI 主题值
   - `:root, [data-theme="dark"]` 选择器：dark 模式变量（canvas, surface, text, border, accent, semantic, radius, space, font-size, chart-color）
   - `[data-theme="light"]` 选择器：light 模式变量
   - TODO 注释标记迁移完成后删除（任务 8.2）

2. **`frontend/src/__tests__/mui-bridge.test.ts`** — 19 个测试用例验证 CSS 文件存在性和关键变量

## TDD Evidence

### RED (test written first, CSS file not yet created)

First attempt with `?raw` import:
```
FAIL  src/__tests__/mui-bridge.test.ts
Error: Failed to resolve import "../styles/mui-bridge.css?raw" from "src/__tests__/mui-bridge.test.ts". Does the file exist?
```

After switching to `readFileSync` approach (`?raw` returned empty string in vitest jsdom env), CSS file still not created:
```
× mui-bridge.css > should be non-empty
  → expected 0 to be greater than 0  (cssContent was '' because file didn't exist)
(19 tests failed)
```

### GREEN (CSS file created, all tests pass)

```
✓ src/__tests__/mui-bridge.test.ts (19 tests) 3ms

Test Files  1 passed (1)
     Tests  19 passed (19)
```

## Verification Results

- `npx tsc --noEmit`: **PASS** (no errors)
- `npx vitest run`: **PASS** (31 tests, 5 files, all green)

## Refactor Review

CSS variable values verified consistent with `theme/index.ts`:

| CSS Variable | theme/index.ts (dark) | CSS (dark) | Match |
|---|---|---|---|
| `--canvas` | `background.default: '#1a1a1a'` | `#1a1a1a` | YES |
| `--surface-1` | `background.paper: '#242424'` | `#242424` | YES |
| `--surface-2` | `custom.surface2: '#2a2a2a'` | `#2a2a2a` | YES |
| `--surface-3` | `custom.surface3: '#333333'` | `#333333` | YES |
| `--text-primary` | `text.primary: 'rgba(255,255,255,0.87)'` | `rgba(255, 255, 255, 0.87)` | YES |
| `--text-secondary` | `text.secondary: 'rgba(255,255,255,0.6)'` | `rgba(255, 255, 255, 0.6)` | YES |
| `--text-tertiary` | `custom.textTertiary: 'rgba(255,255,255,0.38)'` | `rgba(255, 255, 255, 0.38)` | YES |
| `--border-subtle` | `custom.borderSubtle: 'rgba(255,255,255,0.08)'` | `rgba(255, 255, 255, 0.08)` | YES |
| `--border-strong` | `custom.borderStrong: 'rgba(255,255,255,0.2)'` | `rgba(255, 255, 255, 0.2)` | YES |
| `--accent` | `primary.main: '#1976d2'` | `#1976d2` | YES |
| `--space-1` | `spacing: 4` | `4px` | YES |
| `--radius-sm` | `shape.borderRadius: 6` | `6px` | YES |

Light mode values also verified consistent. No refactoring needed.

## Deviations

1. **Test approach**: Initially used Vite `?raw` import (`import cssContent from '../styles/mui-bridge.css?raw'`), but it returned empty string in vitest jsdom environment. Switched to `readFileSync` from `node:fs` with `@ts-expect-error` comments for TypeScript compatibility (project lacks `@types/node`). This is a test-only deviation; the CSS file content is identical to the brief.

## Commit

- Hash: `4dd9e1d`
- Message: `feat(mui): 创建兼容层 mui-bridge.css（CSS 变量 → MUI 主题值映射）`
- Files: `frontend/src/styles/mui-bridge.css`, `frontend/src/__tests__/mui-bridge.test.ts`
