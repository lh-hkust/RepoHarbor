import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Typography,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import type { DockListItem, RepositoryListItem } from '../domain';

/** One checked (repository, dock) pair confirmed for removal. */
export interface RemoveFromDockEntry {
  repoId: string;
  /** `owner/repo` — the batch entry's display name. */
  repoName: string;
  dockId: string;
  dockName: string;
}

interface RemoveFromDockDialogProps {
  open: boolean;
  onClose: () => void;
  /**
   * Repositories currently selected on the global page. Those that belong
   * to no dock are summarized as excluded instead of being proposed.
   */
  repos: RepositoryListItem[];
  /** All known docks; the source of the dock name → id mapping. */
  docks: DockListItem[];
  /** Emits every checked (repo, dock) pair with the dock id resolved. */
  onConfirm: (entries: RemoveFromDockEntry[]) => void;
}

/**
 * T14 (Wave D-B): the global repositories page has no dock context, so a
 * batch remove-from-dock needs a proposal. Each selected repository lists
 * its docks as checkboxes (resolvable ones default to checked) and the
 * summary shows the impact per dock before anything executes.
 *
 * Repositories only carry dock NAMES while removal needs dock ids. A name
 * shared by two docks (or missing from the dock list) cannot be mapped to
 * exactly one dock, so those checkboxes stay unchecked and disabled —
 * removing from the wrong dock is prevented rather than guessed.
 */
export function RemoveFromDockDialog({ open, onClose, repos, docks, onConfirm }: RemoveFromDockDialogProps) {
  const { t } = useConfig();

  const reposWithDocks = useMemo(() => repos.filter(r => r.dock_names.length > 0), [repos]);
  const reposWithoutDocks = useMemo(() => repos.filter(r => r.dock_names.length === 0), [repos]);

  const dockIdByName = useMemo(() => {
    const nameCount = new Map<string, number>();
    docks.forEach(d => nameCount.set(d.name, (nameCount.get(d.name) ?? 0) + 1));
    const byName = new Map<string, string | null>();
    reposWithDocks.forEach(repo => repo.dock_names.forEach(name => {
      if (byName.has(name)) return;
      byName.set(name, nameCount.get(name) === 1 ? docks.find(d => d.name === name)?.id ?? null : null);
    }));
    return byName;
  }, [docks, reposWithDocks]);

  // Checked dock names per repository; resolvable pairs start checked.
  const [checked, setChecked] = useState<Map<string, Set<string>>>(new Map());

  useEffect(() => {
    if (!open) return;
    setChecked(new Map(reposWithDocks.map(repo => [
      repo.id,
      new Set(repo.dock_names.filter(name => dockIdByName.get(name))),
    ])));
  }, [open, reposWithDocks, dockIdByName]);

  const toggleDock = (repoId: string, dockName: string) => {
    setChecked(prev => {
      const next = new Map(prev);
      const names = new Set(next.get(repoId) ?? []);
      if (names.has(dockName)) names.delete(dockName);
      else names.add(dockName);
      next.set(repoId, names);
      return next;
    });
  };

  const selectedPairs = useMemo(() => {
    const pairs: RemoveFromDockEntry[] = [];
    reposWithDocks.forEach(repo => {
      (checked.get(repo.id) ?? []).forEach(dockName => {
        const dockId = dockIdByName.get(dockName);
        if (dockId) {
          pairs.push({ repoId: repo.id, repoName: `${repo.owner}/${repo.repo}`, dockId, dockName });
        }
      });
    });
    return pairs;
  }, [reposWithDocks, checked, dockIdByName]);

  // Impact preview grouped per dock: dock name → repo names leaving it.
  const summaryByDock = useMemo(() => {
    const groups = new Map<string, string[]>();
    selectedPairs.forEach(({ dockName, repoName }) => {
      const names = groups.get(dockName) ?? [];
      names.push(repoName);
      groups.set(dockName, names);
    });
    return [...groups.entries()];
  }, [selectedPairs]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('removeFromDockDialogTitle')}</DialogTitle>
      <DialogContent>
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('removeFromDockWarning')}
        </Alert>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mb: 2 }}>
          {reposWithDocks.map(repo => (
            <Box key={repo.id}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {`${repo.owner}/${repo.repo}`}
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', ml: 2 }}>
                {repo.dock_names.map(dockName => {
                  const resolvable = !!dockIdByName.get(dockName);
                  const isChecked = checked.get(repo.id)?.has(dockName) ?? false;
                  return (
                    <FormControlLabel
                      key={`${repo.id}:${dockName}`}
                      control={
                        <Checkbox
                          size="small"
                          checked={isChecked}
                          onChange={() => toggleDock(repo.id, dockName)}
                          disabled={!resolvable}
                        />
                      }
                      label={resolvable ? dockName : `${dockName} (${t('removeFromDockUnresolvable')})`}
                    />
                  );
                })}
              </Box>
            </Box>
          ))}
        </Box>

        {reposWithoutDocks.length > 0 && (
          <Box sx={{ p: 1.5, bgcolor: 'custom.surface2', borderRadius: 1, mb: 2 }}>
            <Typography variant="body2" color="text.secondary">
              {`${t('removeFromDockNoDockHint')}: ${reposWithoutDocks.map(r => `${r.owner}/${r.repo}`).join(', ')}`}
            </Typography>
          </Box>
        )}

        {selectedPairs.length > 0 && (
          <Box sx={{ p: 1.5, bgcolor: 'custom.surface2', borderRadius: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
              {t('removeFromDockSummaryTitle')}
            </Typography>
            {summaryByDock.map(([dockName, repoNames]) => (
              <Typography key={dockName} variant="body2">
                {`${dockName}: ${repoNames.join(', ')}`}
              </Typography>
            ))}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button color="error" variant="contained" disabled={selectedPairs.length === 0} onClick={() => onConfirm(selectedPairs)}>
          {t('removeFromDock')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
