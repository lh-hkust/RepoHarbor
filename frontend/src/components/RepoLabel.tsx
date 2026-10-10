import { Box, Avatar, Chip, Tooltip, Typography } from '@mui/material';
import { detectPlatform, isKnownPlatformHost } from '../utils/urlValidation';

const PLATFORM_ICONS: Record<string, string> = {
  github: 'GH',
  gitlab: 'GL',
  gitea: 'GT',
  gitee: 'GE',
  bitbucket: 'BB',
};

const PLATFORM_COLORS: Record<string, string> = {
  github: '#24292e',
  gitlab: '#fc6d26',
  gitea: '#609926',
  gitee: '#c71d23',
  bitbucket: '#0052cc',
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
  const iconColor = PLATFORM_COLORS[detectedPlatform] || '#757575';
  const isKnownHost = detectedHostname && isKnownPlatformHost(detectedHostname);
  const shouldShowHostname = showHostname && detectedHostname && !isKnownHost;

  const label = `${owner}/${repo}`;

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
      <Avatar
        sx={{
          width: 24,
          height: 24,
          fontSize: '0.625rem',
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
          {label}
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
