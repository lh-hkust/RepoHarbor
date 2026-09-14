import { Box, Typography } from '@mui/material';

interface FileChangesCellProps {
  added: number;
  modified: number;
  deleted: number;
}

export function FileChangesCell({ added, modified, deleted }: FileChangesCellProps) {
  if (added === 0 && modified === 0 && deleted === 0) {
    return <Typography variant="caption" color="text.secondary">—</Typography>;
  }
  return (
    <Box sx={{ display: 'flex', gap: 0.5 }} aria-label={`+${added} ~${modified} -${deleted}`}>
      {added > 0 && <Typography variant="caption" sx={{ color: 'success.main' }}>+{added}</Typography>}
      {modified > 0 && <Typography variant="caption" sx={{ color: 'warning.main' }}>~{modified}</Typography>}
      {deleted > 0 && <Typography variant="caption" sx={{ color: 'error.main' }}>-{deleted}</Typography>}
    </Box>
  );
}
