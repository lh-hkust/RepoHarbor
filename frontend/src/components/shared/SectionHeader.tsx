import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

interface SectionHeaderProps {
  title: string;
  /** Optional trailing control (view-all button, close button, ...). */
  action?: ReactNode;
  mb?: number;
}

// VI-21: the single block-heading token (h2) shared by Dashboard and the
// storage stats page, sitting below the PageHeader h1 in the two-level
// heading system.
export function SectionHeader({ title, action, mb = 1 }: SectionHeaderProps) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb, flexWrap: 'wrap', rowGap: 0.5 }}>
      <Typography variant="h2" component="h2">{title}</Typography>
      {action}
    </Box>
  );
}
