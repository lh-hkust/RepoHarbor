import { Box, Avatar, Chip, Tooltip, Typography, useTheme } from '@mui/material';
import { detectPlatform, isKnownPlatformHost } from '../utils/urlValidation';
import { useConfig } from '../context/ConfigContext';
import { truncateRepoLabel } from '../utils/truncate';

const PLATFORM_ICONS: Record<string, string> = {
  github: 'GH',
  gitlab: 'GL',
  gitea: 'GT',
  gitee: 'GE',
  bitbucket: 'BB',
};

const PLATFORM_COLORS_LIGHT: Record<string, string> = {
  github: '#24292e',
  gitlab: '#fc6d26',
  gitea: '#609926',
  gitee: '#c71d23',
  bitbucket: '#0052cc',
};

const PLATFORM_COLORS_DARK: Record<string, string> = {
  github: '#f0f0f0',
  gitlab: '#fc8a4d',
  gitea: '#7cc242',
  gitee: '#e84548',
  bitbucket: '#4d94ff',
};

interface RepoLabelProps {
  owner: string;
  repo: string;
  platform?: string;
  url?: string;
  hostname?: string;
  maxWidth?: number | string;
  showHostname?: boolean;
}

export function RepoLabel({
  owner,
  repo,
  platform,
  url,
  hostname,
  maxWidth,
  showHostname = true,
}: RepoLabelProps) {
  const { colorMode } = useConfig();
  const theme = useTheme();
  const isDark = colorMode === 'dark' || theme.palette.mode === 'dark';

  let detectedPlatform = platform || 'unknown';
  let detectedHostname = hostname || '';

  if (url && (!platform || platform === 'unknown' || !hostname)) {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase();
      const detected = detectPlatform(host);
      if (detected) {
        if (!platform || platform === 'unknown') detectedPlatform = detected;
        if (!hostname) detectedHostname = host;
      }
    } catch {
      // invalid URL, skip
    }
  }

  const iconText = PLATFORM_ICONS[detectedPlatform] || '?';
  const colorMap = isDark ? PLATFORM_COLORS_DARK : PLATFORM_COLORS_LIGHT;
  const iconColor = colorMap[detectedPlatform] || (isDark ? '#9b9b9b' : '#757575');
  const isKnownHost = detectedHostname && isKnownPlatformHost(detectedHostname);
  const shouldShowHostname = showHostname && detectedHostname && !isKnownHost;

  const label = `${owner}/${repo}`;
  const maxLen = typeof maxWidth === 'number' ? maxWidth : 200;
  const displayLabel = truncateRepoLabel(owner, repo, maxLen);

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
      <Avatar
        sx={{
          width: 16,
          height: 16,
          fontSize: '0.5rem',
          bgcolor: iconColor,
          flexShrink: 0,
        }}
      >
        {iconText}
      </Avatar>
      <Tooltip title={label} placement="top">
        <Typography
          variant="body2"
          sx={{
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            ...(maxWidth !== undefined ? { maxWidth: typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth } : {}),
          }}
        >
          {displayLabel}
        </Typography>
      </Tooltip>
      {shouldShowHostname && (
        <Chip
          size="small"
          variant="outlined"
          label={detectedHostname}
          sx={{ height: 20, fontSize: '0.6875rem', flexShrink: 0 }}
        />
      )}
    </Box>
  );
}
