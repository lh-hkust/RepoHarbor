import { Box } from '@mui/material';
import { colorHash, getDockIconText, getDockIconContrastText } from '../utils/dockIcon';

export { colorHash, getDockIconText } from '../utils/dockIcon';

export interface DockIconProps {
  name: string;
  size?: number;
  variant?: 'rounded' | 'circle';
  allNames?: string[];
}

export function DockIcon({ name, size = 32, variant = 'rounded', allNames }: DockIconProps) {
  const text = getDockIconText(name, allNames);
  const bgColor = colorHash(name);

  return (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: variant === 'circle' ? '50%' : '30%',
        bgcolor: bgColor,
        color: getDockIconContrastText(bgColor),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: `${Math.round(size * 0.4)}px`,
        fontWeight: 600,
        flexShrink: 0,
        lineHeight: 1,
      }}
    >
      {text}
    </Box>
  );
}
