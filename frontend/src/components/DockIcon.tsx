import { Box } from '@mui/material';
import { useTheme } from '@mui/material';
import type { Theme } from '@mui/material/styles';
import StorageOutlined from '@mui/icons-material/StorageOutlined';

const PRESET_COLOR_KEYS = [
  ['primary', 'main'],
  ['primary', 'dark'],
  ['secondary', 'main'],
  ['success', 'main'],
  ['success', 'dark'],
  ['warning', 'main'],
  ['error', 'main'],
  ['error', 'dark'],
] as const;

const PRESET_COLOR_FALLBACKS: Record<string, string> = {
  'primary.main': '#1976d2',
  'primary.dark': '#11529e',
  'secondary.main': '#dc004e',
  'success.main': '#2e7d32',
  'success.dark': '#1b5e20',
  'warning.main': '#ed6c02',
  'error.main': '#d32f2f',
  'error.dark': '#9a0007',
};

export function colorHash(name: string, theme: Theme): string {
  if (!name) return theme.palette.primary.main;
  let hash = 0;
  const chars = Array.from(name);
  for (let i = 0; i < chars.length; i++) {
    hash = chars[i].codePointAt(0)! + ((hash << 5) - hash);
  }
  const idx = Math.abs(hash) % PRESET_COLOR_KEYS.length;
  const [paletteKey, colorKey] = PRESET_COLOR_KEYS[idx];
  const fallbackKey = `${paletteKey}.${colorKey}`;
  const palette = (theme.palette as unknown as Record<string, Record<string, string>>)[paletteKey];
  return palette?.[colorKey] ?? PRESET_COLOR_FALLBACKS[fallbackKey] ?? theme.palette.primary.main;
}

export function getDockIconText(name: string): string | null {
  if (!name) return null;
  const first = Array.from(name)[0];
  if (!first) return null;
  return first.toUpperCase();
}

export interface DockIconProps {
  name: string;
  size?: number;
  variant?: 'rounded' | 'circle';
}

export function DockIcon({ name, size = 32, variant = 'rounded' }: DockIconProps) {
  const theme = useTheme();
  const text = getDockIconText(name);
  const bgColor = colorHash(name, theme);

  return (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: variant === 'circle' ? '50%' : '30%',
        bgcolor: bgColor,
        color: '#fff',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: `${Math.round(size * 0.4)}px`,
        fontWeight: 600,
        flexShrink: 0,
        lineHeight: 1,
      }}
    >
      {text ?? <StorageOutlined sx={{ fontSize: Math.round(size * 0.5) }} />}
    </Box>
  );
}
