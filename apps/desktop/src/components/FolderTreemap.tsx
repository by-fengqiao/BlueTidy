import { formatBytes } from '../format';
import type { FolderUsageItem, FolderUsageScan } from '../types';

interface Props {
  scan: FolderUsageScan;
  onSelect: (item: FolderUsageItem) => void;
}

export function FolderTreemap({ scan, onSelect }: Props) {
  const items = scan.items.filter((item) => item.bytes > 0).slice(0, 18);
  if (items.length === 0) return <div className="folder-empty-line">当前目录没有可视化项目。</div>;
  const visibleBytes = items.reduce((sum, item) => sum + item.bytes, 0);
  return (
    <div className="folder-treemap" aria-label="空间占用矩形图">
      {items.map((item, index) => {
        const percent = visibleBytes > 0 ? (item.bytes / visibleBytes) * 100 : 0;
        return (
          <button type="button" key={item.path} className={`folder-treemap-cell tone-${index % 6}`}
            style={{ flexGrow: Math.max(item.bytes, visibleBytes * 0.015), flexBasis: `${Math.max(8, percent)}%` }}
            title={`${item.path}\n实际占用 ${formatBytes(item.allocated_bytes)}\n逻辑大小 ${formatBytes(item.logical_bytes)}`}
            onClick={() => onSelect(item)} disabled={item.kind !== 'folder'}>
            <strong>{item.name}</strong>
            <span>{formatBytes(item.bytes)} · {percent.toFixed(percent < 1 ? 1 : 0)}%</span>
          </button>
        );
      })}
    </div>
  );
}
