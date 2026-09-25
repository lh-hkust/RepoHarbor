import { useState, useEffect } from 'react';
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
} from '@mui/material';
import ArrowUpwardOutlined from '@mui/icons-material/ArrowUpwardOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DirEntry } from '../domain';
import { logger } from '../utils/logger';

function getDefaultBrowsePath(): string {
  return navigator.platform.startsWith('Win') ? 'C:\\' : '~';
}

export function FolderPickerModal({ onSelect, onClose }: { onSelect: (path: string) => void; onClose: () => void }) {
  const { t } = useConfig();
  const [path, setPath] = useState(getDefaultBrowsePath());
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [notExist, setNotExist] = useState(false);
  const [driveNotExist, setDriveNotExist] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selecting, setSelecting] = useState(false);

  const isWindows = typeof navigator !== 'undefined' && navigator.platform.toLowerCase().includes('win');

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

  const loadDir = async (p: string) => {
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
  };

  useEffect(() => { loadDir(path); }, []);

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
        detail: { message: e instanceof Error ? e.message : String(e), type: 'error' }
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
  const driveLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  const currentDrive = /^[A-Za-z]:/.test(path) ? path.charAt(0).toUpperCase() : 'C';

  return (
    <Dialog open={true} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('selectFolder')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
          {isWindows && (
            <FormControl size="small" sx={{ minWidth: 70 }}>
              <Select
                value={currentDrive}
                onChange={e => { const letter = e.target.value as string; loadDir(letter + ':\\'); }}
                aria-label={t('selectDrive')}
              >
                {driveLetters.map(letter => (
                  <MenuItem key={letter} value={letter}>{letter}:</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
          <IconButton
            size="small"
            disabled={parentPath === null}
            onClick={() => { if (parentPath) loadDir(parentPath); }}
            title={t('parentDirectory')}
          >
            <ArrowUpwardOutlined />
          </IconButton>
          <Breadcrumbs sx={{ flex: 1, overflow: 'hidden' }}>
            {segments.map((seg, i) => (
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
            ))}
          </Breadcrumbs>
        </Box>
        <TextField
          fullWidth
          value={path}
          onChange={e => { setPath(e.target.value); setNotExist(false); setDriveNotExist(false); }}
          onKeyDown={e => { if (e.key === 'Enter') loadDir(path); }}
        />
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
            {entries.map((e) => (
              <ListItem key={e.name} disablePadding>
                <ListItemButton onClick={() => { const sep = /^[A-Za-z]:[\\/]/.test(path) ? '\\' : '/'; const newPath = path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + sep + e.name; loadDir(newPath); }}>
                  <ListItemText primary={e.name} />
                </ListItemButton>
              </ListItem>
            ))}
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
