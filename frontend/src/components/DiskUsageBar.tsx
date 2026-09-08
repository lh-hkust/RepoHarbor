import type { DiskUsage } from '../domain';
import { useConfig } from '../context/ConfigContext';

interface DiskUsageBarProps {
  usage: DiskUsage;
  label?: string;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

export function DiskUsageBar({ usage, label }: DiskUsageBarProps) {
  const { t } = useConfig();
  const total = usage.total_bytes;
  const used = usage.used_bytes;
  const available = usage.available_bytes;
  const usedPercent = total > 0 ? (used / total) * 100 : 0;
  const availablePercent = 100 - usedPercent;
  const isLow = availablePercent < 20;

  const barColor = isLow ? '#ef4444' : '#3b82f6';
  const textColor = isLow ? 'text-red-600' : 'text-gray-600';

  return (
    <div className="disk-usage-bar">
      {label && <div className="text-sm font-medium mb-1">{label}</div>}
      <div className="flex items-center gap-2">
        <div className="flex-1 h-4 bg-gray-200 rounded overflow-hidden">
          <div
            className="h-full rounded transition-all"
            style={{ width: `${usedPercent}%`, backgroundColor: barColor }}
          />
        </div>
        <span className={`text-xs whitespace-nowrap ${textColor}`}>
          {formatBytes(available)} {t('diskUsageAvailable')} / {formatBytes(total)}
        </span>
      </div>
      {isLow && (
        <div className="text-xs text-red-600 mt-1">
          {t('diskUsageLowSpaceWarning')}
        </div>
      )}
    </div>
  );
}
