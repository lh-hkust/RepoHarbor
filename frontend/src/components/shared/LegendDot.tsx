import { Box } from '@mui/material';

interface LegendDotProps {
  /** Any CSS color (theme.colors[i], palette values, ...). */
  color: string;
}

// VI-26: the single 8px chart-series legend dot shared across the storage
// stats page (platform table, source/release cards, trend chart legends).
export function LegendDot({ color }: LegendDotProps) {
  return (
    <Box
      component="span"
      sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: color, flexShrink: 0 }}
    />
  );
}
