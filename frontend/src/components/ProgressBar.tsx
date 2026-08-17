export function ProgressBar({ progress }: { progress: number }) {
  return <div className="progress-bar"><div className="progress-bar-fill" style={{ width: `${progress}%` }} /></div>;
}
