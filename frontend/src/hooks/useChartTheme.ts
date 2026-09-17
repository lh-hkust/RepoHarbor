import { useTheme } from '@mui/material/styles';
import { useMemo } from 'react';

export interface ChartTheme {
  colors: string[];
  axisColor: string;
  gridColor: string;
  textColor: string;
  danger: string;
  warning: string;
  surface3: string;
}

export function useChartTheme(): ChartTheme {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  return useMemo(() => ({
    colors: isDark
      ? ['#4fc3f7', '#81c784', '#ffb74d', '#e57373', '#ba68c8', '#4dd0e1', '#aed581', '#ff8a65']
      : ['#0288d1', '#388e3c', '#f57c00', '#d32f2f', '#7b1fa2', '#0097a7', '#689f38', '#e64a19'],
    axisColor: theme.palette.text.secondary,
    gridColor: theme.palette.divider,
    textColor: theme.palette.text.primary,
    danger: theme.palette.error.main,
    warning: theme.palette.warning.main,
    surface3: (theme.palette as { custom?: { surface3?: string } }).custom?.surface3 ?? theme.palette.background.paper,
  }), [isDark, theme]);
}
