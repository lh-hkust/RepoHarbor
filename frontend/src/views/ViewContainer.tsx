import { ThreeColumnView } from './ThreeColumnView';

export function ViewContainer({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  return <ThreeColumnView onToast={onToast} />;
}
