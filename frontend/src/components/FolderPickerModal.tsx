import { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Box,
  Typography,
  Button,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Breadcrumbs,
  Link,
  IconButton,
  Select,
  MenuItem,
  FormControl,
  CircularProgress,
  Chip,
} from '@mui/material';
import ArrowUpwardOutlined from '@mui/icons-material/ArrowUpwardOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { toastError } from '../utils/errorMapping';
import type { DirEntry } from '../domain';
import { logger } from '../utils/logger';
import { isWindowsPlatform } from '../utils/platform';
import { systemDrive } from './shared/systemDrive';

interface DriveInfo {
  drive: string;
  label: string;
  available_bytes: number;
}

function getDefaultBrowsePath(): string {
  return isWindowsPlatform() ? `${systemDrive()}\\` : '/';
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function FolderPickerModal({
  onSelect,
  onClose,
}: {
  onSelect: (path: string) => void;
  onClose: () => void;
}) {
  const { t } = useConfig();
  const [path, setPath] = useState(getDefaultBrowsePath());
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [notExist, setNotExist] = useState(false);
  const [driveNotExist, setDriveNotExist] = useState(false);
  const [creating, setCreating] = useState(false);
const [selecting, setSelecting] = useState(false);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [drivesError, setDrivesError] = useState(false);
  const [drivesLoading, setDrivesLoading] = useState(false);
  const [folderSearch, setFolderSearch] = useState('');
  const [recentPaths, setRecentPaths] = useState<string[]>([]);

  const RECENT_PATHS_KEY = 'repoharbor:recent-folder-paths';
  const MAX_RECENT_PATHS = 5;

  useEffect(() => {
    try {
      const stored = localStorage.getItem(RECENT_PATHS_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) setRecentPaths(parsed.slice(0, MAX_RECENT_PATHS));
      }
    } catch (e) {
      logger.warn('folder picker: failed to load recent paths:', e);
    }
  }, []);

  const saveRecentPath = useCallback((selectedPath: string) => {
    setRecentPaths(prev => {
      const updated = [selectedPath, ...prev.filter(p => p !== selectedPath)].slice(0, MAX_RECENT_PATHS);
      try {
        localStorage.setItem(RECENT_PATHS_KEY, JSON.stringify(updated));
      } catch (e) {
        logger.warn('folder picker: failed to save recent paths:', e);
      }
      return updated;
    });
  }, []);

  const isWindows = isWindowsPlatform();

  const filteredEntries = useMemo(() => {
    if (!folderSearch.trim()) return entries;
    const q = folderSearch.toLowerCase();
    return entries.filter(e => e.name.toLowerCase().includes(q));
  }, [entries, folderSearch]);

  const normalizePath = (p: string): string => {
    const isWin = /^[A-Za-z]:[\\/]/.test(p);
    if (isWin) {
      const normalized = p.replace(/\//g, '\\');
      return normalized.charAt(0).toUpperCase() + normalized.slice(1);
    }
    return p.replace(/\\/g, '/');
  };

  const canonicalizePath = async (p: string): Promise<string> => {
    try {
      const res = await api.systemCanonical(p);
      return res.path;
    } catch (e) {
      logger.warn('folder picker: path canonicalization failed:', e);
      return normalizePath(p);
    }
  };

  const checkDriveExists = async (p: string): Promise<boolean> => {
    const winMatch = p.match(/^([A-Za-z]:[\\/])/);
    const root = winMatch ? winMatch[1] : '/';
    try {
      await api.systemBrowse(root);
      return true;
    } catch (e) {
      logger.warn('folder picker: drive existence check failed:', e);
      return false;
    }
  };

  const loadDir = useCallback(async (p: string) => {
    const normalized = normalizePath(p);
    try {
      const e = await api.systemBrowse(normalized);
      setEntries(e.filter((x) => x.is_dir));
      const canonical = await canonicalizePath(normalized);
      setPath(canonical);
      setNotExist(false);
      setDriveNotExist(false);
    } catch (e) {
      logger.warn('folder picker: directory load failed:', e);
      const driveOk = await checkDriveExists(p);
      setNotExist(driveOk);
      setDriveNotExist(!driveOk);
      setEntries([]);
    }
    // canonicalizePath/checkDriveExists are module-level stable imports; safe to omit from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDrives = useCallback(async () => {
    setDrivesLoading(true);
    setDrivesError(false);
    try {
      const result = await api.listDrives();
      setDrives(result);
    } catch (e) {
      logger.warn('folder picker: failed to load drives:', e);
      setDrivesError(true);
    }
    setDrivesLoading(false);
  }, []);

  useEffect(() => {
    loadDrives();
    loadDir(path);
    // Intentional: load once on mount using the initial path.
    // Adding `path` would loop (loadDir -> setPath -> path change -> reload).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDrives, loadDir]);

  const getPathSegments = (p: string): { label: string; path: string }[] => {
    const isWin = /^[A-Za-z]:[\\/]/.test(p);
    if (isWin) {
      const normalized = p.replace(/\//g, '\\').replace(/\\+$/, '');
      const parts = normalized.split('\\').filter(s => s.length > 0);
      const segments: { label: string; path: string }[] = [];
      let current = '';
      for (let i = 0; i < parts.length; i++) {
        if (i === 0) {
          current = parts[i] + '\\';
        } else {
          current = current + '\\' + parts[i];
        }
        segments.push({ label: parts[i], path: current });
      }
      return segments;
    } else {
      const normalized = p.replace(/\/+$/, '');
      const parts = normalized.split('/').filter(s => s.length > 0);
      const segments: { label: string; path: string }[] = [{ label: '/', path: '/' }];
      let current = '';
      for (const part of parts) {
        current = current + '/' + part;
        segments.push({ label: part, path: current });
      }
      return segments;
    }
  };

  const getParentPath = (p: string): string | null => {
    const isWin = /^[A-Za-z]:[\\/]/.test(p);
    if (isWin) {
      const normalized = p.replace(/\//g, '\\').replace(/\\+$/, '');
      const lastSlash = normalized.lastIndexOf('\\');
      if (lastSlash <= 2) return null;
      return normalized.substring(0, lastSlash);
    } else {
      const normalized = p.replace(/\/+$/, '');
      if (normalized === '' || normalized === '/') return null;
      const lastSlash = normalized.lastIndexOf('/');
      if (lastSlash === 0) return '/';
      return normalized.substring(0, lastSlash);
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    try {
      await api.systemMkdir(path);
      setNotExist(false);
      setDriveNotExist(false);
      setCreating(false);
    } catch (e) {
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: toastError(t, e)
      }));
      setCreating(false);
    }
  };

  const handleSelect = async () => {
    const normalized = normalizePath(path);
    setSelecting(true);
    try {
      await api.systemBrowse(normalized);
      const canonical = await canonicalizePath(normalized);
      saveRecentPath(canonical);
      onSelect(canonical);
      onClose();
    } catch (e) {
      logger.warn('folder picker: folder select failed:', e);
      const driveOk = await checkDriveExists(path);
      setNotExist(driveOk);
      setDriveNotExist(!driveOk);
      setEntries([]);
    } finally {
      setSelecting(false);
    }
  };

  const segments = getPathSegments(path);
  const parentPath = getParentPath(path);
  const currentDrive = (() => {
    if (!isWindows || drives.length === 0) return '';
    const match = path.match(/^([A-Za-z]:[\\/])/);
    if (match) return match[1];
    return drives[0]?.drive || `${systemDrive()}\\`;
  })();

  return (
    <Dialog open={true} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('selectFolder')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
          {isWindows && drives.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 120 }}>
              <Select
                value={currentDrive}
                onChange={e => { const drive = e.target.value as string; loadDir(drive); }}
                aria-label={t('selectDrive')}
                renderValue={(value) => {
                  const d = drives.find(dr => dr.drive === value || dr.drive.startsWith(value.charAt(0)));
                  if (d) {
                    return `${d.drive} (${formatBytes(d.available_bytes)})`;
                  }
                  return value;
                }}
              >
                {drives.map(d => (
                  <MenuItem key={d.drive} value={d.drive}>
                    <ListItemText
                      primary={d.drive}
                      secondary={d.label ? `${d.label} - ${t('driveAvailableSpace')}: ${formatBytes(d.available_bytes)}` : `${t('driveAvailableSpace')}: ${formatBytes(d.available_bytes)}`}
                    />
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
          {isWindows && drivesLoading && <CircularProgress size={20} />}
          <IconButton
            size="small"
            disabled={parentPath === null}
            onClick={() => { if (parentPath) loadDir(parentPath); }}
            title={t('parentDirectory')}
          >
            <ArrowUpwardOutlined />
          </IconButton>
          <Breadcrumbs sx={{ flex: 1, overflow: 'hidden' }}>
            {segments.map((seg, i) => {
              const isLast = i === segments.length - 1;
              if (isLast) {
                return (
                  <Typography key={i} sx={{ whiteSpace: 'nowrap', fontWeight: 600, color: 'primary.main' }}>
                    {seg.label}
                  </Typography>
                );
              }
              return (
                <Link
                  key={i}
                  component="button"
                  type="button"
                  underline="hover"
                  onClick={() => loadDir(seg.path)}
                  sx={{ whiteSpace: 'nowrap' }}
                >
                  {seg.label}
                </Link>
              );
            })}
          </Breadcrumbs>
        </Box>
        <TextField
          fullWidth
          value={path}
          onChange={e => { setPath(e.target.value); setNotExist(false); setDriveNotExist(false); }}
          onKeyDown={e => { if (e.key === 'Enter') loadDir(path); }}
          placeholder=""
        />
        <TextField
          fullWidth
          size="small"
          placeholder={t('searchFolders')}
          value={folderSearch}
          onChange={e => setFolderSearch(e.target.value)}
          sx={{ mt: 1 }}
        />
        {recentPaths.length > 0 && (
          <Box sx={{ mt: 1, display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
            <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5 }}>{t('recentPaths')}:</Typography>
            {recentPaths.map(rp => (
              <Chip
                key={rp}
                size="small"
                label={rp}
                variant="outlined"
                onClick={() => loadDir(rp)}
              />
            ))}
          </Box>
        )}
        {drivesError && (
          <Box sx={{ mt: 1, p: 1, bgcolor: 'custom.surface2', borderRadius: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('drivesLoadError')}</Typography>
          </Box>
        )}
        {driveNotExist && (
          <Box sx={{ mt: 1, p: 1, bgcolor: 'custom.surface2', borderRadius: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('driveNotExist')}</Typography>
          </Box>
        )}
        {notExist && (
          <Box sx={{ mt: 1, p: 1, bgcolor: 'custom.surface2', borderRadius: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('folderNotExist')}</Typography>
            <Button variant="contained" size="small" disabled={creating} onClick={handleCreate}>
              {creating ? t('creating') : t('createFolder')}
            </Button>
          </Box>
        )}
        <Box sx={{ mt: 1, maxHeight: 300, overflowY: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <List>
            {filteredEntries.map((e) => (
              <ListItem key={e.name} disablePadding>
                <ListItemButton
                  sx={{
                    cursor: 'pointer',
                    borderLeft: 3,
                    borderColor: 'transparent',
                    '&:hover': {
                      bgcolor: 'action.hover',
                      borderColor: 'primary.main',
                    },
                    '&:hover .MuiListItemText-primary': { color: 'primary.main' },
                  }}
                  onClick={() => { const sep = /^[A-Za-z]:[\\/]/.test(path) ? '\\' : '/'; const newPath = path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + sep + e.name; loadDir(newPath); }}
                >
                  <ListItemText primary={e.name} />
                </ListItemButton>
              </ListItem>
            ))}
            {folderSearch.trim() && filteredEntries.length === 0 && (
              <ListItem>
                <Typography variant="body2" color="text.secondary">{t('noFoldersFound')}</Typography>
              </ListItem>
            )}
          </List>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button variant="contained" onClick={handleSelect} disabled={selecting}>{t('selectFolder')}</Button>
      </DialogActions>
    </Dialog>
  );
}
