import { useState } from 'react';
import type { ReleaseFilter } from '../domain';

const PLATFORM_OPTIONS = ['win', 'linux', 'macos'];
const FORMAT_OPTIONS = ['exe', 'msi', 'dmg', 'zip', 'tar.gz', 'rpm', 'deb'];

export function ReleaseFilterModal({
  filter,
  onSave,
  onCancel,
}: {
  filter: ReleaseFilter | null;
  onSave: (filter: ReleaseFilter | null) => void;
  onCancel: () => void;
}) {
  const [platforms, setPlatforms] = useState<string[]>(filter?.platforms ?? []);
  const [formats, setFormats] = useState<string[]>(filter?.formats ?? []);
  const [keepVersions, setKeepVersions] = useState<number>(filter?.keep_versions ?? 3);
  const [mouseDownPos, setMouseDownPos] = useState<{ x: number; y: number } | null>(null);

  const togglePlatform = (p: string) => {
    setPlatforms(prev => prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]);
  };
  const toggleFormat = (f: string) => {
    setFormats(prev => prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f]);
  };

  const save = () => {
    onSave({ platforms, formats, keep_versions: keepVersions });
  };
  const clear = () => {
    onSave(null);
  };

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) setMouseDownPos({ x: e.clientX, y: e.clientY }); }} onClick={(e) => { if (e.target === e.currentTarget && mouseDownPos) { const dx = e.clientX - mouseDownPos.x; const dy = e.clientY - mouseDownPos.y; if (Math.sqrt(dx * dx + dy * dy) < 5) onCancel(); } setMouseDownPos(null); }}>
      <div className="modal-content" onClick={e => e.stopPropagation()}>
        <h3>Release Filter</h3>

        <div className="filter-section">
          <label className="filter-label">Platforms</label>
          <div className="checkbox-group">
            {PLATFORM_OPTIONS.map(p => (
              <label key={p} className="checkbox-label">
                <input type="checkbox" checked={platforms.includes(p)} onChange={() => togglePlatform(p)} />
                {p}
              </label>
            ))}
          </div>
        </div>

        <div className="filter-section">
          <label className="filter-label">Formats</label>
          <div className="checkbox-group">
            {FORMAT_OPTIONS.map(f => (
              <label key={f} className="checkbox-label">
                <input type="checkbox" checked={formats.includes(f)} onChange={() => toggleFormat(f)} />
                {f}
              </label>
            ))}
          </div>
        </div>

        <div className="filter-section">
          <label className="filter-label">Keep Versions</label>
          <input
            type="number"
            min={0}
            max={100}
            value={keepVersions}
            onChange={e => setKeepVersions(parseInt(e.target.value) || 0)}
            className="number-input"
          />
          <span className="filter-hint">0 = keep all</span>
        </div>

        <div className="modal-actions">
          <button className="btn btn-secondary" onClick={clear}>Clear Filter</button>
          <button className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          <button className="btn btn-primary" onClick={save}>Save</button>
        </div>
      </div>
    </div>
  );
}
