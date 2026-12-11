import { Box, Card, CardActionArea, CardContent, Tooltip, Typography } from '@mui/material';
import type { Breakpoint, SxProps } from '@mui/material/styles';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import type { ReactNode } from 'react';

export interface StatCardProps {
  icon: ReactNode;
  label: string;
  value: string | number;
  /** MUI palette path (e.g. 'error.main') tinting icon and value. */
  color?: string;
  /** When provided the card becomes clickable through CardActionArea. */
  onClick?: () => void;
  /** Optional ⓘ affordance next to the label (VI-13: text.secondary, not disabled). */
  labelTooltip?: string;
}

// VI-19/VI-20: the single top-stat card paradigm shared by Dashboard and the
// storage stats page — 20px icon, h3 value with tabular-nums. Hover comes from
// the global MuiCard override, so no per-card hover duplication is declared
// here.
export const STAT_CARD_MIN_HEIGHT = 92;

export type StatCardGridColumns = Partial<Record<Breakpoint, number>>;

// Column counts per breakpoint for the six-card key-stats row. The counts
// divide the number of cards, so every row is full and no row is left with a
// short remainder of wider cards (the previous 150px flex-basis wrap produced
// uneven 4+2 rows on common desktop widths). Six columns start at xl, not lg:
// the key-stats area is two thirds of the page next to the sidebar, so at
// lg the six cards would be about 100px wide and clip their labels.
export const STAT_CARD_GRID_COLUMNS: StatCardGridColumns = { xs: 1, sm: 2, md: 3, xl: 6 };

function gridTracks(columns: StatCardGridColumns) {
  const entries = Object.entries(columns).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number',
  );
  // minmax(0, 1fr): every track is equal and a long value cannot widen one
  // column past the others.
  return Object.fromEntries(entries.map(([breakpoint, count]) => [breakpoint, `repeat(${count}, minmax(0, 1fr))`]));
}

interface StatCardGridProps {
  children: ReactNode;
  /** Column count per breakpoint; counts should divide the number of cards. */
  columns?: StatCardGridColumns;
  sx?: SxProps;
}

// Lays StatCards out on a fixed-column grid: cards are equal width within a
// row and across rows, and grid-auto-rows: 1fr keeps every row the same height.
export function StatCardGrid({ children, columns = STAT_CARD_GRID_COLUMNS, sx }: StatCardGridProps) {
  const baseSx = {
    display: 'grid',
    gridTemplateColumns: gridTracks(columns),
    gridAutoRows: '1fr',
    gap: 2,
  };
  return (
    <Box sx={sx ? [baseSx, ...(Array.isArray(sx) ? sx : [sx])] : baseSx}>
      {children}
    </Box>
  );
}

function StatCardBody({ icon, label, value, color, labelTooltip }: StatCardProps) {
  return (
    <CardContent sx={{ p: 2, '&:last-child': { pb: 2 }, display: 'flex', alignItems: 'center', gap: 1, height: '100%' }}>
      <Box sx={{ display: 'inline-flex', flexShrink: 0, color: color ?? 'text.secondary', '& .MuiSvgIcon-root': { fontSize: 20 } }}>
        {icon}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="h3" color={color} sx={{ fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          {label}
          {labelTooltip && (
            <Tooltip title={labelTooltip}>
              <InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.secondary' }} />
            </Tooltip>
          )}
        </Typography>
      </Box>
    </CardContent>
  );
}

export function StatCard({ icon, label, value, color, onClick, labelTooltip }: StatCardProps) {
  // The card fills one StatCardGrid cell (stretch), so its width comes from the
  // grid track instead of a flex basis.
  const cardSx = { minWidth: 0, minHeight: STAT_CARD_MIN_HEIGHT, display: 'flex', flexDirection: 'column' } as const;
  return (
    <Card sx={cardSx}>
      {onClick ? (
        <CardActionArea onClick={onClick} sx={{ height: '100%' }}>
          <StatCardBody icon={icon} label={label} value={value} color={color} labelTooltip={labelTooltip} />
        </CardActionArea>
      ) : (
        <StatCardBody icon={icon} label={label} value={value} color={color} labelTooltip={labelTooltip} />
      )}
    </Card>
  );
}
