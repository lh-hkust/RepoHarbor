import { Box, TextField } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';

export interface DateRangeFilterProps {
  /** Label for the start date field (i18n). */
  fromLabel: string;
  /** Label for the end date field (i18n). */
  toLabel: string;
  /** Placeholder hint shown inside each field, e.g. `YYYY-MM-DD` (i18n). */
  formatHint: string;
  /** Start date value (YYYY-MM-DD) or ''. */
  fromValue: string;
  /** End date value (YYYY-MM-DD) or ''. */
  toValue: string;
  /** Change handler for the start date. */
  onFromChange: (value: string) => void;
  /** Change handler for the end date. */
  onToChange: (value: string) => void;
  /** Disable both fields. */
  disabled?: boolean;
  /** Extra sx on the container Box. */
  sx?: SxProps<Theme>;
}

/**
 * Shared date-range filter: a row of two `type="date"` TextFields with labels
 * that are always shrunk (so they never overlap the placeholder). The
 * placeholder is driven by `formatHint` (i18n `dateFormatHint`,
 * e.g. `YYYY-MM-DD`) instead of the browser default mixed-script string.
 *
 * Replaces the bare `TextField type="date"` pair in TaskHistoryView
 * (D-16/D-17).
 */
export function DateRangeFilter({
  fromLabel,
  toLabel,
  formatHint,
  fromValue,
  toValue,
  onFromChange,
  onToChange,
  disabled,
  sx,
}: DateRangeFilterProps) {
  return (
    <Box sx={{ display: 'flex', gap: 1, alignItems: 'flex-end', ...sx }}>
      <TextField
        type="date"
        size="small"
        label={fromLabel}
        value={fromValue}
        onChange={(e) => onFromChange(e.target.value)}
        disabled={disabled}
        slotProps={{
          inputLabel: { shrink: true },
          input: { inputProps: { placeholder: formatHint } },
        }}
        sx={{ minWidth: 150 }}
      />
      <TextField
        type="date"
        size="small"
        label={toLabel}
        value={toValue}
        onChange={(e) => onToChange(e.target.value)}
        disabled={disabled}
        slotProps={{
          inputLabel: { shrink: true },
          input: { inputProps: { placeholder: formatHint } },
        }}
        sx={{ minWidth: 150 }}
      />
    </Box>
  );
}
