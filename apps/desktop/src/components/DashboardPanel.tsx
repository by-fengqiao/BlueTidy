import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  BrushCleaning,
  CheckCircle2,
  Gauge,
  HardDrive,
  History,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { formatBytes, supportLabel } from '../format';
import type { MigrationTransaction, ScanResult, SoftwareAsset } from '../types';

interface Props {
  scan: ScanResult | null;
  selected: SoftwareAsset | null;
  transactions: MigrationTransaction[];
  targetRoot: string;
  scanning: boolean;
  onScan: () => void;
  onOpenAssets: () => void;
  onOpenCleanup: (asset?: SoftwareAsset) => void;
  onOpenMigration: (asset?: SoftwareAsset) => void;
  onOpenTransactions: () => void;
}

export function DashboardPanel({
  scan,
  selected,
  transactions,
  targetRoot,
  scanning,
  onScan,
  onOpenAssets,
  onOpenCleanup,
  onOpenMigration,
  onOpenTransactions,
}: Props) {
  const assets = scan?.assets ?? [];
  const cDriveAssets = assets.filter((asset) => asset.on_system_drive);
  const cDriveMigratable = cDriveAssets.filter((asset) => asset.migration.support !== 'blocked');
  const cleanupReady = assets.filter((asset) => Boolean(asset.install_location));
  const blockedAssets = assets.filter((asset) => asset.migration.support === 'blocked');
  const committedTransactions = transactions.filter((tx) => tx.status === 'committed');
  const cDriveBytes = cDriveMigratable.reduce((sum, asset) => sum + estimateMigrationBytes(asset), 0);
  const topCDriveAssets = [...cDriveMigratable]
    .sort((left, right) => estimateMigrationBytes(right) - estimateMigrationBytes(left))
    .slice(0, 5);
  const topCleanupAsset = selected?.install_location ? selected : cleanupReady[0];
  const topMigrationAsset = topCDriveAssets[0] ?? selected ?? undefined;

  if (!scan) {
    return (
      <section className="dashboard-main dashboard-empty-state">
        <div className="dashboard-hero dashboard-hero-empty">
          <div>
            <div className="eyebrow">DASHBOARD</div>
            <h2>先扫描</h2>
            <p>生成空间、瘦身和回滚概览。</p>
          </div>
          <button type="button" className="primary icon-text" onClick={onScan} disabled={scanning}>
            {scanning ? <RefreshCw size={15} className="spin" /> : <Search size={15} />}
            {scanning ? '扫描中' : '扫描资产'}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="dashboard-main">
      <div className="dashboard-hero">
        <div className="dashboard-hero-copy">
          <div className="eyebrow">DASHBOARD</div>
          <h2>C 盘概览</h2>
          <p>先看可释放空间。</p>
        </div>
        <div className="dashboard-drive-flow" aria-label="迁移方向">
          <span><HardDrive size={15} /> C:\</span>
          <ArrowRight size={16} />
          <span>{targetRoot ? targetDriveLabel(targetRoot) : '未设置目标'}</span>
        </div>
      </div>

      <div className="dashboard-cards" aria-label="首页指标">
        <DashboardCard
          icon={<HardDrive size={18} />}
          label="可迁出"
          value={formatBytes(cDriveBytes)}
          desc={`${cDriveMigratable.length} 个候选`}
          tone="blue"
          action="处理迁移"
          onClick={() => onOpenMigration(topMigrationAsset)}
          disabled={cDriveMigratable.length === 0}
        />
        <DashboardCard
          icon={<BrushCleaning size={18} />}
          label="待瘦身"
          value={`${cleanupReady.length} 个`}
          desc="目录明确"
          tone="mint"
          action="分析清理"
          onClick={() => onOpenCleanup(topCleanupAsset)}
          disabled={!topCleanupAsset}
        />
        <DashboardCard
          icon={<ShieldAlert size={18} />}
          label="受限资产"
          value={`${blockedAssets.length} 个`}
          desc="查看原因"
          tone="amber"
          action="查看资产"
          onClick={onOpenAssets}
          disabled={blockedAssets.length === 0}
        />
        <DashboardCard
          icon={<History size={18} />}
          label="可回滚事务"
          value={`${committedTransactions.length} 个`}
          desc={`${transactions.length} 条记录`}
          tone="rose"
          action="打开回滚"
          onClick={onOpenTransactions}
          disabled={transactions.length === 0}
        />
      </div>

      <div className="dashboard-grid">
        <section className="dashboard-panel dashboard-priority">
          <div className="dashboard-section-head">
            <span><Route size={15} /> C 盘优先</span>
            <button type="button" className="ghost icon-text" onClick={() => onOpenMigration(topMigrationAsset)} disabled={!topMigrationAsset}>
              <Route size={14} /> 生成计划
            </button>
          </div>
          <div className="dashboard-asset-list">
            {topCDriveAssets.length === 0 && (
              <div className="dashboard-empty-line">
                <CheckCircle2 size={16} />
                暂无候选
              </div>
            )}
            {topCDriveAssets.map((asset, index) => (
              <button
                type="button"
                key={asset.id}
                className={clsx('dashboard-asset-row', `support-${asset.migration.support}`)}
                onClick={() => onOpenMigration(asset)}
              >
                <span className="dashboard-rank">{index + 1}</span>
                <span className="dashboard-asset-copy">
                  <strong>{asset.name}</strong>
                  <small>{asset.install_location ?? '未知路径'}</small>
                </span>
                <span className="dashboard-asset-meta">
                  <strong>{formatBytes(estimateMigrationBytes(asset))}</strong>
                  <small>{supportLabel(asset.migration.support)}</small>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="dashboard-panel dashboard-next">
          <div className="dashboard-section-head">
            <span><Gauge size={15} /> 下一步</span>
          </div>
          <div className="dashboard-actions">
            <button type="button" className="dashboard-action" onClick={onScan} disabled={scanning}>
              <span><Boxes size={16} /> 重新扫描</span>
              <small>刷新资产线索。</small>
            </button>
            <button type="button" className="dashboard-action" onClick={() => onOpenMigration(topMigrationAsset)} disabled={!topMigrationAsset}>
              <span><HardDrive size={16} /> 释放 C 盘</span>
              <small>{targetRoot ? `目标 ${targetRoot}` : '先选目标目录。'}</small>
            </button>
            <button type="button" className="dashboard-action" onClick={() => onOpenCleanup(topCleanupAsset)} disabled={!topCleanupAsset}>
              <span><BrushCleaning size={16} /> 瘦身清理</span>
              <small>只清软件目录。</small>
            </button>
            <button type="button" className="dashboard-action" onClick={onOpenTransactions}>
              <span><History size={16} /> 检查回滚</span>
              <small>{committedTransactions.length > 0 ? `${committedTransactions.length} 个可回滚。` : '暂无可回滚。'}</small>
            </button>
          </div>
        </section>

        <section className="dashboard-panel dashboard-health">
          <div className="dashboard-section-head">
            <span><AlertTriangle size={15} /> C 盘状态</span>
          </div>
          <div className="detail-grid dashboard-health-grid">
            <Metric label="C 盘资产" value={`${cDriveAssets.length} 个`} />
            <Metric label="迁移候选" value={`${cDriveMigratable.length} 个`} />
            <Metric label="预计释放" value={formatBytes(cDriveBytes)} />
            <Metric label="扫描耗时" value={`${scan.stats.duration_ms} ms`} />
          </div>
        </section>
      </div>
    </section>
  );
}

function DashboardCard({
  icon,
  label,
  value,
  desc,
  tone,
  action,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  desc: string;
  tone: 'blue' | 'mint' | 'amber' | 'rose';
  action: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <article className={clsx('dashboard-card', `dashboard-${tone}`)}>
      <span className="dashboard-card-icon">{icon}</span>
      <span className="dashboard-card-label">{label}</span>
      <strong>{value}</strong>
      <small>{desc}</small>
      <button type="button" className="ghost icon-text" onClick={onClick} disabled={disabled}>
        {action} <ArrowRight size={14} />
      </button>
    </article>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function estimateMigrationBytes(asset: SoftwareAsset) {
  return asset.migration.estimated_bytes > 0 ? asset.migration.estimated_bytes : asset.size_bytes;
}

function targetDriveLabel(path: string) {
  const trimmed = path.trim();
  const drive = trimmed.match(/^[a-z]:/i)?.[0].toUpperCase();
  return drive ? `${drive}\\ 目标盘` : trimmed;
}
