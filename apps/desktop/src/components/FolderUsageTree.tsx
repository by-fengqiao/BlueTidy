import { ChevronDown, ChevronRight, File, Folder, FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { formatBytes } from '../format';
import type { FolderUsageItem, FolderUsageScan } from '../types';

interface Props {
  scan: FolderUsageScan;
  scans: Record<string, FolderUsageScan>;
  selectedPath?: string;
  onLoad: (path: string) => Promise<void>;
  onSelect: (item: FolderUsageItem) => void;
}

export function FolderUsageTree({ scan, scans, selectedPath, onLoad, onSelect }: Props) {
  const root: FolderUsageItem = {
    name: scan.root,
    path: scan.root,
    bytes: scan.total_bytes,
    logical_bytes: scan.logical_bytes,
    allocated_bytes: scan.allocated_bytes,
    file_count: scan.file_count,
    directory_count: scan.directory_count,
    unreadable_count: scan.unreadable_count,
    kind: 'folder',
  };
  return (
    <div className="folder-tree" role="tree" aria-label="磁盘目录占用树">
      <TreeRow item={root} parentBytes={scan.total_bytes} depth={0} initiallyOpen scans={scans}
        selectedPath={selectedPath} onLoad={onLoad} onSelect={onSelect} />
    </div>
  );
}

interface RowProps extends Omit<Props, 'scan'> {
  item: FolderUsageItem;
  parentBytes: number;
  depth: number;
  initiallyOpen?: boolean;
}

function TreeRow({ item, parentBytes, depth, initiallyOpen = false, scans, selectedPath, onLoad, onSelect }: RowProps) {
  const [open, setOpen] = useState(initiallyOpen);
  const children = scans[pathKey(item.path)]?.items ?? [];
  const isFolder = item.kind === 'folder';
  const percent = parentBytes > 0 ? (item.bytes / parentBytes) * 100 : 0;

  const toggle = async () => {
    if (!isFolder) return;
    if (!open && !scans[pathKey(item.path)]) await onLoad(item.path);
    setOpen((value) => !value);
  };

  return (
    <div role="treeitem" aria-expanded={isFolder ? open : undefined}>
      <div className={`folder-tree-row${selectedPath === item.path ? ' selected' : ''}`} style={{ paddingLeft: 6 + depth * 14 }}>
        <button type="button" className="folder-tree-toggle" onClick={toggle} disabled={!isFolder}
          aria-label={open ? `折叠 ${item.name}` : `展开 ${item.name}`}>
          {isFolder ? (open ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : <span />}
        </button>
        <button type="button" className="folder-tree-name" onClick={() => onSelect(item)} title={item.path}>
          {isFolder ? (open ? <FolderOpen size={15} /> : <Folder size={15} />) : <File size={14} />}
          <span>{item.name}</span>
        </button>
        <span className="folder-tree-percent"><i style={{ width: `${Math.min(100, percent)}%` }} />{percent.toFixed(percent < 1 ? 1 : 0)}%</span>
        <strong>{formatBytes(item.bytes)}</strong>
        <span className="folder-tree-count" title={`${item.file_count} 个文件，${item.directory_count} 个目录`}>
          {isFolder ? item.file_count + item.directory_count : '—'}
        </span>
      </div>
      {open && children.map((child) => (
        <TreeRow key={child.path} item={child} parentBytes={item.bytes} depth={depth + 1} scans={scans}
          selectedPath={selectedPath} onLoad={onLoad} onSelect={onSelect} />
      ))}
    </div>
  );
}

export function pathKey(path: string) {
  return path.replaceAll('/', '\\').toLowerCase();
}
