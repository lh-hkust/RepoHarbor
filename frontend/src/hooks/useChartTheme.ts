import { useTheme } from '@mui/material/styles';
import { useMemo } from 'react';

/** The five parts of the RepoHarbor footprint (the usage breakdown donut), in legend order. */
export type ChartCategoryKey = 'source' | 'release' | 'cache' | 'programData' | 'otherFiles';

/**
 * Every role a storage chart series can take. A colour belongs to the role,
 * never to the position of a series inside a chart, so a category keeps its
 * colour across charts and when other parts are missing from a chart.
 */
export type ChartSeriesKey =
  | ChartCategoryKey
  // The scanned dock usage: RepoHarbor's data as a whole.
  | 'total'
  // File count line of the count trend chart; the same role as the total.
  | 'files'
  // Sync-item count line: source and release together, so a neutral colour.
  | 'syncItems'
  // Anomaly points of the size trend chart.
  | 'anomaly';

/**
 * Colours of the five composition categories, light and dark. They avoid the
 * hues of the semantic colours (the primary blue-violet of the whole, the
 * warning orange and the error red), reach a 3:1 contrast on the light card
 * background and a 4.5:1 contrast on the dark one, and any two of them differ
 * enough to tell apart in a donut with normal colour vision; the text legend
 * beside the donut tells the categories apart for everyone else.
 */
const CATEGORY_COLORS: Record<'light' | 'dark', Record<ChartCategoryKey, string>> = {
  light: { source: '#0d9488', release: '#8f5c3a', cache: '#1f7da3', programData: '#d2608c', otherFiles: '#2f2b3b' },
  dark: { source: '#0fb89f', release: '#b98a63', cache: '#74c6e7', programData: '#f08db3', otherFiles: '#7d8590' },
};

export interface ChartTheme {
  /**
   * Positional palette. Only the platform donut still uses it (ranked by
   * usage); every category colour comes from `series`.
   */
  colors: string[];
  /** Colour per chart role; see `ChartSeriesKey`. */
  series: Record<ChartSeriesKey, string>;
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
      ? ['#0fb89f', '#b88bf0', '#8bb0f0', '#8bf0c8', '#b0f08b', '#f0e08b', '#f09d8b', '#f08bb0']
      : ['#0d9488', '#9a6ad2', '#5e9ad2', '#5ed2a6', '#8ad25e', '#d2c25e', '#d27b5e', '#d25e8a'],
    series: {
      ...(isDark ? CATEGORY_COLORS.dark : CATEGORY_COLORS.light),
      // Roles that keep their meaning across the page read the theme tokens:
      // the whole is the primary colour, the anomaly points stay in the
      // warning colour (R19).
      total: theme.palette.primary.main,
      files: theme.palette.primary.main,
      syncItems: theme.palette.text.secondary,
      anomaly: theme.palette.warning.main,
    },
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
