// Shared recharts replacement for the storage chart tests (same approach as
// StorageTrendPanel.test.tsx): every recharts component becomes a placeholder
// that records the props it received and mounts its children inside an <svg>
// so the production components keep their SVG context. Nothing is spread
// onto the DOM, which keeps jsdom free of unknown-prop warnings.
import { vi } from 'vitest';
import type { ReactNode } from 'react';

export const rechartsSpy = {
  areaChartProps: vi.fn(),
  areaProps: vi.fn(),
  xAxisProps: vi.fn(),
  yAxisProps: vi.fn(),
  gridProps: vi.fn(),
  tooltipProps: vi.fn(),
  containerProps: vi.fn(),
  pieChartProps: vi.fn(),
  pieProps: vi.fn(),
  cellProps: vi.fn(),
};

type Props = Record<string, unknown>;

function leaf(spy: (props: Props) => void, testId: string) {
  const Leaf = (props: Props) => {
    spy(props);
    return <g data-testid={testId} />;
  };
  Leaf.displayName = 'RechartsLeaf';
  return Leaf;
}

function svgWrapper(spy: (props: Props) => void, testId: string) {
  const Wrapper = (props: Props) => {
    spy(props);
    return <svg data-testid={testId}>{props.children as ReactNode}</svg>;
  };
  Wrapper.displayName = 'RechartsWrapper';
  return Wrapper;
}

/** The module shape `vi.mock('recharts', ...)` returns. */
export function createRechartsMock() {
  const Pie = (props: Props) => {
    rechartsSpy.pieProps(props);
    return <g data-testid="recharts-pie">{props.children as ReactNode}</g>;
  };
  const Tooltip = (props: Props) => {
    rechartsSpy.tooltipProps(props);
    return null;
  };
  const ResponsiveContainer = (props: Props) => {
    rechartsSpy.containerProps(props);
    return <div data-testid="recharts-container">{props.children as ReactNode}</div>;
  };
  return {
    AreaChart: svgWrapper(rechartsSpy.areaChartProps, 'recharts-area-chart'),
    Area: leaf(rechartsSpy.areaProps, 'recharts-area'),
    XAxis: leaf(rechartsSpy.xAxisProps, 'recharts-xaxis'),
    YAxis: leaf(rechartsSpy.yAxisProps, 'recharts-yaxis'),
    CartesianGrid: leaf(rechartsSpy.gridProps, 'recharts-grid'),
    Tooltip,
    ResponsiveContainer,
    PieChart: svgWrapper(rechartsSpy.pieChartProps, 'recharts-pie-chart'),
    Pie,
    Cell: leaf(rechartsSpy.cellProps, 'recharts-cell'),
  };
}
