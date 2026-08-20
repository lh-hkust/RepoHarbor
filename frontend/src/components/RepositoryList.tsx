import { useConfig } from '../context/ConfigContext';

export function RepositoryList() {
  const { repositories, selectedRepo, setSelectedRepo } = useConfig();
  return (
    <div className="repo-list">
      <div className="column-header">
        <span>仓库</span>
      </div>
      <div className="repo-items">
        {repositories.map(repo => (
          <div
            key={repo.id}
            className={`repo-item ${selectedRepo === repo.id ? 'selected' : ''}`}
            onClick={() => setSelectedRepo(repo.id)}
          >
            <span className="repo-icon">📦</span>
            <span className="repo-name">{repo.owner}/{repo.repo}</span>
          </div>
        ))}
        {repositories.length === 0 && (
          <div className="empty-state">No repositories in this dock</div>
        )}
      </div>
    </div>
  );
}
