import { Box } from '@mui/material';
import { useTheme } from '@mui/material/styles';

interface StatusDotProps {
  status: string | null | undefined;
}

const PURPLE = '#9c27b0';

export function StatusDot({ status }: StatusDotProps) {
  const theme = useTheme();
  const colorMap: Record<string, string> = {
    success: theme.palette.success.main,
    failed: theme.palette.error.main,
    running: theme.palette.info.main,
    pending: theme.palette.warning.main,
    cancelled: theme.palette.text.disabled,
    interrupted: PURPLE,
  };
  const color = colorMap[status || ''] ?? theme.palette.text.disabled;
  return (
    <Box
      component="span"
      sx={{
        width: 8,
        height: 8,
        borderRadius: '50%',
        display: 'inline-block',
        bgcolor: color,
      }}
    />
  );
}
