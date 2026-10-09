import { Box, Avatar, Chip, Tooltip, Typography } from '@mui/material';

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

const KNOWN_HOSTS: Record<string, string> = {
  'github.com': 'github',
  'gitlab.com': 'gitlab',
  'gitea.com': 'gitea',
  'gitee.com': 'gitee',
  'bitbucket.org': 'bitbucket',
};

function detectPlatformFromUrl(url: string): { platform: string; hostname: string } | null {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    const platform = KNOWN_HOSTS[hostname];
    if (platform) return { platform, hostname };
    if (hostname.includes('gitlab')) return { platform: 'gitlab', hostname };
    if (hostname.includes('github')) return { platform: 'github', hostname };
    if (hostname.includes('gitea')) return { platform: 'gitea', hostname };
    if (hostname.includes('gitee')) return { platform: 'gitee', hostname };
    if (hostname.includes('bitbucket')) return { platform: 'bitbucket', hostname };
    return { platform: 'unknown', hostname };
  } catch {
    return null;
  }
}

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
    const detected = detectPlatformFromUrl(url);
    if (detected) {
      if (!platform || platform === 'unknown') detectedPlatform = detected.platform;
      if (!hostname) detectedHostname = detected.hostname;
    }
  }

  const iconText = PLATFORM_ICONS[detectedPlatform] || '?';
  const iconColor = PLATFORM_COLORS[detectedPlatform] || '#757575';
  const isKnownHost = detectedHostname && KNOWN_HOSTS[detectedHostname];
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
