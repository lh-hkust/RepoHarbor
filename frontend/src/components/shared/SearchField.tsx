import { TextField, InputAdornment, IconButton } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ClearIcon from '@mui/icons-material/Clear';
import type { SxProps, Theme } from '@mui/material/styles';

export interface SearchFieldProps {
  /** Placeholder text. */
  placeholder: string;
  /** Current value of the controlled input. */
  value: string;
  /** Change handler receiving the raw string value. */
  onChange: (value: string) => void;
  /** aria-label for the clear button. i18n key `searchClear` is expected. */
  clearLabel: string;
  /** Disable the input. */
  disabled?: boolean;
  /** Flex grow the input (default true to fill available row width). */
  fullWidth?: boolean;
  /** Minimum width. Defaults to 200. */
  minWidth?: number;
  /** Extra sx. */
  sx?: SxProps<Theme>;
}

/**
 * Shared search field: TextField with a leading SearchIcon and a trailing
 * clear (×) IconButton shown only when the value is non-empty and the field is
 * not disabled. The clear button's aria-label comes from the caller (i18n
 * `searchClear`).
 *
 * Replaces the bare TextField search inputs in RepoToolbar (D-14) and
 * SyncItemManagementView (D-15).
 */
export function SearchField({
  placeholder,
  value,
  onChange,
  clearLabel,
  disabled,
  fullWidth = true,
  minWidth = 200,
  sx,
}: SearchFieldProps) {
  const showClear = value !== '' && !disabled;
  return (
    <TextField
      size="small"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      fullWidth={fullWidth}
      sx={{ minWidth, ...sx }}
      slotProps={{
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          ),
          endAdornment: showClear ? (
            <InputAdornment position="end">
              <IconButton
                size="small"
                aria-label={clearLabel}
                edge="end"
                onClick={() => onChange('')}
              >
                <ClearIcon fontSize="small" />
              </IconButton>
            </InputAdornment>
          ) : null,
        },
      }}
    />
  );
}
