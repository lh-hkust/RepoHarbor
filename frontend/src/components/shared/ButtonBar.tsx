import { Box } from '@mui/material';
import type { ReactNode } from 'react';
import type { SxProps, Theme } from '@mui/material/styles';

export interface ButtonBarProps {
  /** Button content. Primary (contained) buttons should be placed last (right). */
  children: ReactNode;
  /** Allow wrapping. Defaults to false so a button group stays on one line. */
  wrap?: boolean;
  /** Extra sx on the container Box. */
  sx?: SxProps<Theme>;
}

/**
 * Shared button bar: a single non-wrapping flex row of small buttons with
 * consistent height and no-wrap text. Convention: secondary (outlined) buttons
 * on the left, primary (contained) on the right — pass children in that order.
 *
 * Replaces the ad-hoc button rows in SettingsView (D-20/D-21/D-22/D-23) that
 * wrapped onto a second line and had mismatched heights/variants.
 */
export function ButtonBar({ children, wrap = false, sx }: ButtonBarProps) {
  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1,
        alignItems: 'center',
        flexWrap: wrap ? 'wrap' : 'nowrap',
        // Every direct child button gets the same rhythm.
        '& .MuiButton-root': {
          size: 'small',
          whiteSpace: 'nowrap',
          minHeight: 36,
          // A button never compresses below its content width: a squeezed
          // MUI button stacks the icon above the text and turns into a tall
          // square, which is exactly what this bar exists to prevent.
          flexShrink: 0,
          minWidth: 'max-content',
        },
        ...sx,
      }}
    >
      {children}
    </Box>
  );
}

/**
 * Shared button bar sx shortcut for call sites that already render a Box and
 * just want the same button styling without wrapping. Kept here so the magic
 * numbers live in one place.
 */
export const buttonBarSx: SxProps<Theme> = {
  display: 'flex',
  gap: 1,
  alignItems: 'center',
  flexWrap: 'nowrap',
  '& .MuiButton-root': {
    whiteSpace: 'nowrap',
    minHeight: 36,
    flexShrink: 0,
    minWidth: 'max-content',
  },
};
