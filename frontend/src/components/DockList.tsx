import { useConfig } from '../context/ConfigContext';

export function DockList() {
  const { docks, selectedDock, setSelectedDock } = useConfig();
  return (
    <div className="dock-list">
      <div className="column-header">
        <span>渡口</span>
      </div>
      <div className="dock-items">
        {docks.map(dock => (
          <div
            key={dock.id}
            className={`dock-item ${selectedDock === dock.id ? 'selected' : ''}`}
            onClick={() => setSelectedDock(dock.id)}
          >
            <span className="dock-icon">📁</span>
            <span className="dock-name">{dock.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
