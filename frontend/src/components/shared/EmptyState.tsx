import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  illustration?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  maxWidth?: number | string;
}

export function EmptyState({ icon, illustration, title, description, action, maxWidth = 400 }: EmptyStateProps) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, maxWidth, py: 4 }}>
      {illustration && <Box sx={{ mb: 1, color: 'text.secondary' }}>{illustration}</Box>}
      {icon}
      <Typography variant="h6">{title}</Typography>
      {description && <Typography color="text.secondary">{description}</Typography>}
      {action}
    </Box>
  );
}
