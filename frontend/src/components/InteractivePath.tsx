import { useConfig } from '../context/ConfigContext';

export function InteractivePath({ path, exists = true }: { path: string; exists?: boolean }) {
  const { t } = useConfig();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(path);
    } catch {
      await fetch('/api/clipboard', { method: 'POST', body: JSON.stringify({ text: path }), headers: { 'Content-Type': 'application/json' } });
    }
  };

  const handleOpen = async () => {
    if (!exists) {
      alert(t('pathNotExist'));
      return;
    }
    try {
      const res = await fetch('/api/fs/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      if (res.status === 404) alert(t('pathNotExist'));
      else if (res.status === 403) alert(t('pathNotAllowed'));
      else if (!res.ok) alert(t('openFolderFailed'));
    } catch {
      alert(t('openFolderFailed'));
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    handleCopy();
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      handleOpen();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleCopy();
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      handleOpen();
    }
  };

  return (
    <span
      onClick={(e) => {
        if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
          handleCtrlClick(e);
        } else {
          handleClick(e);
        }
      }}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="button"
      aria-label={t('pathAriaLabel')}
      title={exists ? t('pathTooltip') : t('pathNotExist')}
      className={`interactive-path ${!exists ? 'disabled' : ''}`}
    >
      {path}
    </span>
  );
}
