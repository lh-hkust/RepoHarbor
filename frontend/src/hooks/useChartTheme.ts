import { useState, useEffect } from 'react';

export interface ChartTheme {
  colors: string[];
  axisColor: string;
  gridColor: string;
  textColor: string;
  danger: string;
  warning: string;
  surface3: string;
}

function readChartTheme(): ChartTheme {
  const style = getComputedStyle(document.documentElement);
  const colors: string[] = [];
  for (let i = 1; i <= 8; i++) {
    const val = style.getPropertyValue(`--chart-color-${i}`).trim();
    if (val) colors.push(val);
  }
  return {
    colors: colors.length > 0 ? colors : ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#999999'],
    axisColor: style.getPropertyValue('--chart-axis-color').trim() || '#5e5e5e',
    gridColor: style.getPropertyValue('--chart-grid-color').trim() || '#232327',
    textColor: style.getPropertyValue('--chart-text-color').trim() || '#9b9b9b',
    danger: style.getPropertyValue('--danger').trim() || '#e5484d',
    warning: style.getPropertyValue('--warning').trim() || '#f5a623',
    surface3: style.getPropertyValue('--surface-3').trim() || '#1c1c20',
  };
}

export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState<ChartTheme>(readChartTheme);

  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(readChartTheme());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-font-size'],
    });
    return () => observer.disconnect();
  }, []);

  return theme;
}
