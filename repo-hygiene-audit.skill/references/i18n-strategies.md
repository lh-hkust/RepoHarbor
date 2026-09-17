# i18n Documentation Audit Strategies

> Use when audit findings touch bilingual documentation (English + Chinese).

## Audit Approach

### 1. Pair Verification
For every `*.md` file, check if a `*.zh-CN.md` counterpart exists (and vice versa).

```
English:  docs/tutorials/getting-started.md
Chinese:   docs/tutorials/getting-started.zh-CN.md
```

### 2. Link Integrity
- `README.md` links to English docs
- `README.zh-CN.md` links to Chinese docs
- No cross-language links (English README should not link to `.zh-CN.md`)

### 3. Content Parity
- Both language versions should cover the same topics
- Code blocks should be identical (code is language-agnostic)
- Section headings should correspond (translated, not remapped)

### 4. Suffix Convention
- English (default): no suffix — e.g., `getting-started.md`
- Chinese: `.zh-CN.md` suffix — e.g., `getting-started.zh-CN.md`
- No other language suffixes unless project policy changes

## Common i18n Findings

| Finding | Severity | Fix |
|---------|----------|-----|
| Missing Chinese counterpart for English doc | Medium | Create `.zh-CN.md` translation |
| Missing English counterpart for Chinese doc | Medium | Create English original |
| README links point to wrong language | Low | Fix links to match language |
| Content drift between language versions | Medium | Sync content, update both |
| Non-standard suffix (e.g., `.cn.md`, `.zh.md`) | Low | Rename to `.zh-CN.md` |
| Chinese content in English doc (or vice versa) | Low | Move to correct language file |

## Fix Strategy

When fixing i18n issues:
1. **Always update BOTH language versions** when content changes
2. **English is the source of truth** — translate from English to Chinese
3. **Code blocks are shared** — identical in both versions
4. **Links are language-scoped** — each README links only to its own language
