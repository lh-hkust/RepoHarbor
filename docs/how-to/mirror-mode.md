# Mirror Mode

Mirror mode makes the target directory an exact replica of the source — files not present in the source are deleted.

## Enable Mirror Mode

Update the sync item via API:

```bash
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"mirror": true}'
```

## Safety Mechanisms

- File-by-file preview before each sync; writes only after confirmation
- `.git`, `.DS_Store`, `node_modules` are never modified
- Deleting a dock only removes configuration; managed files can optionally be deleted
- RepoHarbor never deletes unrelated local files

## Disable Mirror Mode

Set `mirror: false`. After disabling, extra local files are preserved.

## Caveats

> ⚠️ Mirror mode deletes files in the target that don't exist in the source. When enabling for the first time, carefully review the deletion list in the preview.
