import { Box } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import type { ReactNode } from 'react';

interface PageContainerProps {
  children: ReactNode;
  maxWidth?: number | string | Record<string, number | string>;
  sx?: SxProps<Theme>;
}

export function PageContainer({ children, maxWidth, sx }: PageContainerProps) {
  return (
    <Box
      sx={{
        maxWidth: maxWidth ?? { xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1400 },
        px: { xs: 2, sm: 3 },
        mx: 'auto',
        ...(sx as Record<string, unknown>),
      }}
    >
      {children}
    </Box>
  );
}
