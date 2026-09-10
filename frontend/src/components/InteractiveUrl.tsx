import { useConfig } from '../context/ConfigContext';

export function InteractiveUrl({ url }: { url: string }) {
  const { t } = useConfig();

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (!win) {
      alert(t('popupBlocked'));
    }
  };

  const handleCtrlClick = (e: React.MouseEvent) => {
    const isModifier = e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey);
    if (isModifier) {
      e.preventDefault();
      navigator.clipboard.writeText(url).then(() => {
      }).catch(() => {
        fetch('/api/clipboard', { method: 'POST', body: JSON.stringify({ text: url }), headers: { 'Content-Type': 'application/json' } });
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const win = window.open(url, '_blank', 'noopener,noreferrer');
      if (!win) alert(t('popupBlocked'));
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      navigator.clipboard.writeText(url).catch(() => {
        fetch('/api/clipboard', { method: 'POST', body: JSON.stringify({ text: url }), headers: { 'Content-Type': 'application/json' } });
      });
    }
  };

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        if (e.metaKey || (!navigator.userAgent.includes('Mac') && e.ctrlKey)) {
          handleCtrlClick(e);
        } else {
          handleClick(e);
        }
      }}
      onKeyDown={handleKeyDown}
      tabIndex={0}
      role="link"
      aria-label={t('urlAriaLabel')}
      title={t('urlTooltip')}
      className="interactive-url"
    >
      {url}
    </a>
  );
}
