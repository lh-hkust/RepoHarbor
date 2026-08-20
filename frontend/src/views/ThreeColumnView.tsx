import { DockList } from '../components/DockList';
import { RepositoryList } from '../components/RepositoryList';
import { SyncItemPanel } from '../components/SyncItemPanel';

export function ThreeColumnView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  return (
    <div className="three-column-view">
      <DockList />
      <RepositoryList />
      <SyncItemPanel onToast={onToast} />
    </div>
  );
}
