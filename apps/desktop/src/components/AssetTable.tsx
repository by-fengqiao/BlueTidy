import clsx from 'clsx';
import {
  Archive,
  ArrowDownAZ,
  Box,
  Code2,
  Copy,
  Database,
  Film,
  FolderOpen,
  Gamepad2,
  Globe2,
  HardDrive,
  Image,
  Music2,
  Package,
  Search,
  Shield,
  ShieldAlert,
  TerminalSquare,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { formatBytes, riskLabel, sourceLabel, supportLabel } from '../format';
import type { MigrationSupport, RiskLevel, SoftwareAsset, SupportFilter } from '../types';

interface Props {
  assets: SoftwareAsset[];
  selectedId: string | null;
  batchSelectedIds?: string[];
  query: string;
  filter: SupportFilter;
  onQuery: (value: string) => void;
  onFilter: (value: SupportFilter) => void;
  onSelect: (asset: SoftwareAsset) => void;
  onToggleBatch?: (asset: SoftwareAsset) => void;
  onBatchSelect?: (assets: SoftwareAsset[]) => void;
  onBatchClear?: () => void;
}

type SortKey = 'name' | 'size' | 'risk' | 'support';

const sortOptions: Array<{ key: SortKey; label: string }> = [
  { key: 'name', label: '名称' },
  { key: 'size', label: '体积' },
  { key: 'risk', label: '风险' },
  { key: 'support', label: '迁移' },
];

const riskRank: Record<RiskLevel, number> = {
  blocked: 4,
  high: 3,
  medium: 2,
  low: 1,
};

const supportRank: Record<MigrationSupport, number> = {
  safe: 1,
  caution: 2,
  unknown: 3,
  blocked: 4,
};

const iconPalettes = [
  ['#4ac7ff', '#147cff'],
  ['#57e2b8', '#0fb67d'],
  ['#ffbd35', '#ff8a00'],
  ['#ff8bb8', '#ff4e83'],
  ['#b8a7ff', '#7258ff'],
  ['#8cecff', '#16a8d8'],
  ['#ffd166', '#f7a400'],
  ['#9ee493', '#38b86d'],
];

export function AssetTable({
  assets,
  selectedId,
  batchSelectedIds = [],
  query,
  filter,
  onQuery,
  onFilter,
  onSelect,
  onToggleBatch,
  onBatchSelect,
  onBatchClear,
}: Props) {
  const [sortKey, setSortKey] = useState<SortKey>('size');
  const [visibleCount, setVisibleCount] = useState(100);

  const sortedAssets = useMemo(() => {
    return [...assets].sort((left, right) => {
      if (sortKey === 'size') return right.size_bytes - left.size_bytes || left.name.localeCompare(right.name);
      if (sortKey === 'risk') return riskRank[right.risk] - riskRank[left.risk] || right.size_bytes - left.size_bytes;
      if (sortKey === 'support') {
        return supportRank[left.migration.support] - supportRank[right.migration.support] || right.size_bytes - left.size_bytes;
      }
      return left.name.localeCompare(right.name, 'zh-CN');
    });
  }, [assets, sortKey]);

  useEffect(() => {
    setVisibleCount(100);
  }, [assets, query, filter, sortKey]);

  const stats = useMemo(() => {
    return assets.reduce(
      (acc, asset) => {
        acc.total += 1;
        acc[asset.migration.support] += 1;
        acc.bytes += asset.size_bytes;
        return acc;
      },
      { total: 0, safe: 0, caution: 0, blocked: 0, unknown: 0, bytes: 0 } as Record<MigrationSupport | 'total' | 'bytes', number>,
    );
  }, [assets]);

  return (
    <div className="asset-panel">
      <div className="asset-tools">
        <label className="search-box">
          <Search size={14} />
          <input name="assetSearch" aria-label="搜索软件资产" autoComplete="off" value={query} onChange={(event) => onQuery(event.target.value)} placeholder="搜索软件、厂商、版本、路径…" />
        </label>
        <div className="asset-overview" aria-label="资产统计">
          <span><HardDrive size={13} /> {stats.total} 项</span>
          <span>{formatBytes(stats.bytes)}</span>
          <span className="support-safe">{stats.safe} 可迁移</span>
          <span className="support-blocked">{stats.blocked} 阻止</span>
        </div>
        <div className="segmented" aria-label="迁移状态筛选">
          {(['all', 'safe', 'caution', 'blocked'] as SupportFilter[]).map((item) => (
            <button
              key={item}
              type="button"
              className={clsx(filter === item && 'active')}
              onClick={() => onFilter(item)}
            >
              {item === 'all' ? '全部' : supportLabel(item)}
            </button>
          ))}
        </div>
        <div className="asset-sortbar" aria-label="资产排序">
          <span><ArrowDownAZ size={13} /> 排序</span>
          {sortOptions.map((item) => (
            <button
              key={item.key}
              type="button"
              className={clsx(sortKey === item.key && 'active')}
              onClick={() => setSortKey(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {onBatchSelect && onBatchClear && (
          <div className="asset-batchbar" aria-label="批量选择">
            <span>{batchSelectedIds.length} 已选</span>
            <button type="button" onClick={() => onBatchSelect(sortedAssets)}>全选</button>
            <button type="button" onClick={() => onBatchSelect(sortedAssets.filter(isOnSystemDrive))}>C盘</button>
            <button type="button" onClick={() => onBatchSelect(sortedAssets.filter((asset) => asset.migration.support !== 'blocked'))}>可迁移</button>
            <button type="button" onClick={onBatchClear}>清空</button>
          </div>
        )}
      </div>
      <div className="asset-body">
        {sortedAssets.length === 0 && (
          <div className="asset-empty">
            <ShieldAlert size={18} />
            没有匹配的软件资产
          </div>
        )}
        {sortedAssets.slice(0, visibleCount).map((asset) => (
          <div
            key={asset.id}
            className={clsx('asset-row', `support-${asset.migration.support}`, selectedId === asset.id && 'selected')}
            onClick={() => onSelect(asset)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onSelect(asset);
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={`查看 ${asset.name} 的治理详情`}
            aria-pressed={selectedId === asset.id}
            title={asset.install_location ?? asset.name}
          >
            <div className="asset-name-cell">
              {onToggleBatch && (
                <input
                  className="asset-check"
                  type="checkbox"
                  checked={batchSelectedIds.includes(asset.id)}
                  aria-label={`选择 ${asset.name}`}
                  onClick={(event) => event.stopPropagation()}
                  onChange={() => onToggleBatch(asset)}
                />
              )}
              <AssetIcon asset={asset} />
              <span className="asset-name-wrap">
                <span className="asset-name">{asset.name}</span>
                <span className="asset-publisher">{asset.publisher ?? '未知发布者'}</span>
              </span>
            </div>
            <div className="asset-meta-line">
              <span className={clsx('status-pill', `support-${asset.migration.support}`)}>{supportLabel(asset.migration.support)}</span>
              <span className={clsx('status-pill', `risk-${asset.risk}`)}>{riskLabel(asset.risk)}</span>
              <span className="mono-cell">{formatBytes(asset.size_bytes)}</span>
            </div>
            <div className="asset-path-line">
              <span>{asset.install_kind.toUpperCase()} · {asset.sources.map(sourceLabel).join(' / ')}</span>
              <span>{asset.install_location ?? '缺少安装目录'}</span>
            </div>
          </div>
        ))}
        {sortedAssets.length > visibleCount && (
          <button type="button" className="asset-load-more" onClick={() => setVisibleCount((count) => count + 100)}>
            显示更多（剩余 {sortedAssets.length - visibleCount} 项）
          </button>
        )}
      </div>
    </div>
  );
}

function isOnSystemDrive(asset: SoftwareAsset) {
  return asset.on_system_drive;
}

function AssetIcon({ asset }: { asset: SoftwareAsset }) {
  const { Icon, mark } = iconForAsset(asset);
  const hash = stableHash(`${asset.name}|${asset.publisher ?? ''}|${asset.install_location ?? ''}`);
  const palette = iconPalettes[hash % iconPalettes.length];

  if (asset.display_icon && isLikelyImagePath(asset.display_icon)) {
    return (
      <span className="asset-icon asset-icon-real">
        <img src={asset.display_icon} alt="" width="36" height="36" loading="lazy" />
        <span className="asset-icon-mark">{mark}</span>
      </span>
    );
  }

  return (
    <span
      className={clsx('asset-icon', `asset-icon-shape-${hash % 5}`)}
      style={{ '--icon-a': palette[0], '--icon-b': palette[1] } as React.CSSProperties}
    >
      <Icon size={17} strokeWidth={2.7} />
      <span className="asset-icon-mark">{mark}</span>
    </span>
  );
}

function iconForAsset(asset: SoftwareAsset): { Icon: LucideIcon; mark: string } {
  const text = `${asset.name} ${asset.publisher ?? ''} ${asset.install_location ?? ''}`.toLowerCase();
  if (asset.sources.includes('steam')) return { Icon: Gamepad2, mark: 'ST' };
  if (asset.sources.includes('epic')) return { Icon: Gamepad2, mark: 'EP' };
  if (asset.sources.includes('xbox')) return { Icon: Gamepad2, mark: 'XB' };
  if (asset.sources.includes('microsoft_store')) return { Icon: Package, mark: 'MS' };
  if (asset.sources.includes('scoop')) return { Icon: Package, mark: 'S' };
  if (asset.sources.includes('winget')) return { Icon: Box, mark: 'W' };
  if (asset.risk === 'blocked') return { Icon: ShieldAlert, mark: '!' };
  if (text.includes('chrome') || text.includes('edge') || text.includes('firefox') || text.includes('browser')) {
    return { Icon: Globe2, mark: 'WEB' };
  }
  if (text.includes('visual studio') || text.includes('jetbrains') || text.includes('code') || text.includes('sdk') || text.includes('git')) {
    return { Icon: Code2, mark: 'DEV' };
  }
  if (text.includes('game') || text.includes('steam') || text.includes('epic')) return { Icon: Gamepad2, mark: 'G' };
  if (text.includes('media') || text.includes('video') || text.includes('ffmpeg') || text.includes('player')) {
    return { Icon: Film, mark: 'M' };
  }
  if (text.includes('photo') || text.includes('image') || text.includes('adobe') || text.includes('paint')) {
    return { Icon: Image, mark: 'IMG' };
  }
  if (text.includes('music') || text.includes('audio')) return { Icon: Music2, mark: 'A' };
  if (text.includes('database') || text.includes('mysql') || text.includes('postgres') || text.includes('redis')) {
    return { Icon: Database, mark: 'DB' };
  }
  if (asset.install_kind === 'msi') return { Icon: Archive, mark: 'MSI' };
  if (asset.install_kind === 'exe') return { Icon: Wrench, mark: 'EXE' };
  if (asset.migration.support === 'safe') return { Icon: Shield, mark: 'OK' };
  return { Icon: Box, mark: asset.name.slice(0, 2).toUpperCase() };
}

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function isLikelyImagePath(value: string): boolean {
  return /\.(png|jpg|jpeg|webp|gif|svg)$/i.test(value);
}

export function AssetQuickActions({
  asset,
  onOpenAssetFolder,
  onCopyError,
}: {
  asset: SoftwareAsset | null;
  onOpenAssetFolder: (asset: SoftwareAsset) => Promise<void>;
  onCopyError: (error: unknown) => void;
}) {
  if (!asset) return null;
  return (
    <div className="quick-actions">
      <button
        type="button"
        className="icon-action"
        title="复制安装路径"
        aria-label="复制安装路径"
        disabled={!asset.install_location}
        onClick={() => {
          if (!asset.install_location) return;
          if (!navigator.clipboard) {
            onCopyError(new Error('当前环境不支持剪贴板访问。'));
            return;
          }
          navigator.clipboard.writeText(asset.install_location).catch(onCopyError);
        }}
      >
        <Copy size={14} />
      </button>
      <button
        type="button"
        className="icon-action"
        title="安装目录"
        aria-label="打开安装目录"
        disabled={!asset.install_location}
        onClick={() => onOpenAssetFolder(asset)}
      >
        <FolderOpen size={14} />
      </button>
    </div>
  );
}
