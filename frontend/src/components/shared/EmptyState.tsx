import { Box, Typography } from '@mui/material';
import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  illustration?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  maxWidth?: number | string;
  fullHeight?: boolean;
  /** VI-27: compact variant for placeholder cards (no 50vh reserve, tighter padding). */
  compact?: boolean;
}

export function EmptyState({ icon, illustration, title, description, action, maxWidth = 400, fullHeight = false, compact = false }: EmptyStateProps) {
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        maxWidth,
        py: compact ? 2 : 4,
        ...(fullHeight && { height: '100%' }),
        ...(!compact && { minHeight: fullHeight ? '100%' : '50vh' }),
      }}
    >
      {illustration && <Box sx={{ mb: 1, color: 'text.secondary' }}>{illustration}</Box>}
      {icon}
      <Typography variant="h6">{title}</Typography>
      {description && <Typography color="text.secondary">{description}</Typography>}
      {action}
    </Box>
  );
}
