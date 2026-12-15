import { Card, CardContent } from '@mui/material';
import type { CardProps } from '@mui/material';
import type { ReactNode } from 'react';
import { SectionHeader } from '../shared';

/** Request state every chart block of the overview takes from the page. */
export type StorageBlockStatus = 'loading' | 'error' | 'ready';

export interface StorageChartCardProps extends Omit<CardProps, 'title'> {
  /** Short block title rendered through the shared section header token. */
  heading: string;
  /** Node aligned to the right of the title (a button or an info icon). */
  titleAction?: ReactNode;
  /** At most one explanatory line between the title and the chart body. */
  caption?: ReactNode;
  children: ReactNode;
}

/**
 * The common frame of every chart block on the storage overview (v2): a
 * Card with the section-header title row, an optional one-line caption and
 * a body that stretches to the row height so side-by-side cards stay equal.
 * Purely presentational; the data arrives through the children.
 */
export function StorageChartCard({ heading, titleAction, caption, children, sx, ...cardProps }: StorageChartCardProps) {
  const baseSx = {
    minWidth: 0,
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
  } as const;
  return (
    <Card
      {...cardProps}
      sx={sx ? [baseSx, ...(Array.isArray(sx) ? sx : [sx])] : baseSx}
    >
      <CardContent
        sx={{
          p: 1.5,
          '&:last-child': { pb: 1.5 },
          display: 'flex',
          flexDirection: 'column',
          gap: 1,
          height: '100%',
          minWidth: 0,
        }}
      >
        <SectionHeader title={heading} action={titleAction} mb={0} />
        {caption}
        {children}
      </CardContent>
    </Card>
  );
}
