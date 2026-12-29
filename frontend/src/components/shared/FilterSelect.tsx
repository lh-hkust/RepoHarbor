import { useId, type ReactNode } from 'react';
import { FormControl, InputLabel, Select, MenuItem, type SelectProps } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';

export interface FilterSelectOption {
  value: string;
  label: string;
}

export interface FilterSelectProps {
  /** Label shown both as the floating InputLabel and the Select's `label`. */
  label: string;
  /** Current value of the controlled select. */
  value: string;
  /** Change handler receiving the raw string value. */
  onChange: (value: string) => void;
  /** Options shorthand. Mutually exclusive with `children`. */
  options?: FilterSelectOption[];
  /** Menu items. Mutually exclusive with `options`. */
  children?: ReactNode;
  /** Renders the selected value (mirrors MUI Select `renderValue`). */
  renderValue?: SelectProps['renderValue'];
  /** When true the empty option (value '') is a valid selection and the label stays floated. */
  displayEmpty?: boolean;
  /** Disable the control. */
  disabled?: boolean;
  /** Minimum width. Defaults to 160. */
  minWidth?: number;
  /** Extra sx on the FormControl. */
  sx?: SxProps<Theme>;
  /** aria-label forwarded to the Select for screen readers. */
  ariaLabel?: string;
}

/**
 * Shared filter Select: FormControl + InputLabel + Select, all `size="small"`.
 *
 * The label and InputLabel are paired through a generated id so the label
 * floats above the value without overlapping it when `displayEmpty` keeps an
 * option selected. `minWidth` defaults to 160 so the row of filters shares a
 * consistent rhythm.
 *
 * Replaces the ad-hoc FormControl/InputLabel/Select blocks in RepoTable
 * (D-13/D-25) and SyncItemManagementView (D-30).
 */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
  children,
  renderValue,
  displayEmpty,
  disabled,
  minWidth = 160,
  sx,
  ariaLabel,
}: FilterSelectProps) {
  const labelId = useId();
  return (
    <FormControl size="small" sx={{ minWidth, ...sx }}>
      <InputLabel id={labelId} shrink>{label}</InputLabel>
      <Select
        labelId={labelId}
        label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        displayEmpty={displayEmpty}
        disabled={disabled}
        renderValue={renderValue}
        aria-label={ariaLabel ?? label}
        // `notched` is what the NotchedOutline reads to keep the notch open;
        // passing it via slotProps.inputLabel.shrink is already handled above.
      >
        {options
          ? options.map((opt) => (
              <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
            ))
          : children}
      </Select>
    </FormControl>
  );
}
