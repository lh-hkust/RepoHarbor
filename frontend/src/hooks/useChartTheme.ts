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
  getDashPattern: (index: number) => string | undefined;
}

export function useChartTheme(): ChartTheme {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  return useMemo(() => ({
    colors: isDark
      ? ['#8b8df0', '#b88bf0', '#8bb0f0', '#8bf0c8', '#b0f08b', '#f0e08b', '#f09d8b', '#f08bb0']
      : ['#5e6ad2', '#9a6ad2', '#5e9ad2', '#5ed2a6', '#8ad25e', '#d2c25e', '#d27b5e', '#d25e8a'],
    axisColor: theme.palette.text.secondary,
    gridColor: theme.palette.divider,
    textColor: theme.palette.text.primary,
    danger: theme.palette.error.main,
    warning: theme.palette.warning.main,
    surface3: (theme.palette as { custom?: { surface3?: string } }).custom?.surface3 ?? theme.palette.background.paper,
    getDashPattern: (index: number) => {
      const patterns = [undefined, '5 5', '2 2'];
      return patterns[index % patterns.length];
    },
  }), [isDark, theme]);
}
