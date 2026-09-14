interface FileChangesCellProps {
  added: number;
  modified: number;
  deleted: number;
}

export function FileChangesCell({ added, modified, deleted }: FileChangesCellProps) {
  if (added === 0 && modified === 0 && deleted === 0) {
    return <span className="text-tertiary">—</span>;
  }
  return (
    <span className="flex-row gap-1" aria-label={`+${added} ~${modified} -${deleted}`}>
      {added > 0 && <span className="task-stat-add">+{added}</span>}
      {modified > 0 && <span className="task-stat-mod">~{modified}</span>}
      {deleted > 0 && <span className="task-stat-del">-{deleted}</span>}
    </span>
  );
}
