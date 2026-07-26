import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  BrushCleaning,
  CheckCircle2,
  HardDrive,
  History,
  RefreshCw,
  Route,
  Search,
} from 'lucide-react';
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
  onAnalyzeDisk: () => void;
  onGovernAssets: () => void;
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
  onAnalyzeDisk,
  onGovernAssets,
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
  const recommendedAsset = topCDriveAssets[0];
  const topCleanupAsset = selected?.install_location ? selected : cleanupReady[0];

  if (!scan) {
    return (
      <section className="dashboard-main dashboard-empty-state">
        <div className="dashboard-onboarding">
          <span className="dashboard-onboarding-icon"><Search size={26} /></span>
          <div className="eyebrow">BLUE TIDY · 当前目标</div>
          <h2>释放 C 盘空间</h2>
          <p>先分析磁盘空间去哪了，或扫描软件资产并判断哪些软件可以安全治理。</p>
          <div className="dashboard-entry-actions">
            <button type="button" className="primary icon-text" onClick={onAnalyzeDisk}><HardDrive size={17} aria-hidden="true" /> 分析磁盘空间</button>
            <button type="button" className="ghost icon-text" onClick={onGovernAssets}><Boxes size={17} aria-hidden="true" /> 治理软件资产</button>
          </div>
          <button type="button" className="dashboard-scan-link" onClick={onScan} disabled={scanning}>
            {scanning ? <RefreshCw size={15} className="spin" aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
            {scanning ? '正在扫描软件资产…' : '立即扫描软件资产'}
          </button>
          <small>核心扫描只读取路径与容量元数据，不会移动或删除文件。</small>
        </div>
      </section>
    );
  }

  const hasRecommendation = Boolean(recommendedAsset);
  const recommendedBytes = recommendedAsset ? estimateMigrationBytes(recommendedAsset) : 0;
  const primaryDescription = hasRecommendation
    ? `优先候选：${recommendedAsset.name}，预计可迁出 ${formatBytes(recommendedBytes)}。${recommendedAsset.migration.reason}`
    : cDriveAssets.length > 0
      ? '已识别到 C 盘软件，但当前候选存在阻断项。可先查看资产证据或进行瘦身清理。'
      : '可以从全量资产中查看软件，或重新扫描以获取最新结果。';

  return (
    <section className="dashboard-main">
      <section className={clsx('dashboard-primary-task', !hasRecommendation && 'dashboard-primary-task-clear')} aria-labelledby="primary-task-title">
        <div className="dashboard-primary-copy">
          <div className="eyebrow">当前优先任务</div>
          <h2 id="primary-task-title">释放 C 盘空间</h2>
          <p>{primaryDescription}</p>
          <div className="dashboard-entry-actions">
            <button type="button" className="primary icon-text" onClick={onAnalyzeDisk}><HardDrive size={16} aria-hidden="true" /> 分析磁盘空间</button>
            <button type="button" className="ghost icon-text" onClick={onGovernAssets}><Boxes size={16} aria-hidden="true" /> 治理软件资产</button>
          </div>
        </div>

        <div className="dashboard-primary-impact" aria-label="优先任务预计收益">
          <span>{hasRecommendation ? '本次预计释放' : '可迁出空间'}</span>
          <strong>{formatBytes(hasRecommendation ? recommendedBytes : cDriveBytes)}</strong>
          <small>{hasRecommendation ? `第 1 优先级，共 ${cDriveMigratable.length} 个候选` : `${cDriveMigratable.length} 个可迁移候选`}</small>
          <div className="dashboard-drive-flow" aria-label="迁移方向">
            <span><HardDrive size={15} /> C:\</span>
            <ArrowRight size={16} />
            <span>{targetRoot ? targetDriveLabel(targetRoot) : '选择目标目录'}</span>
          </div>
        </div>
      </section>

      <section className="dashboard-stats" aria-label="扫描摘要">
        <Metric label="C 盘候选" value={`${cDriveMigratable.length} 个`} detail={`预计 ${formatBytes(cDriveBytes)}`} />
        <Metric label="可安全清理" value={`${cleanupReady.length} 个`} detail="可分析缓存、日志与临时目录" />
        <Metric label="高风险项目" value={`${blockedAssets.length} 个`} detail="存在迁移阻断项" />
        <Metric label="可回滚事务" value={`${committedTransactions.length} 个`} detail={`${transactions.length} 条操作记录`} />
      </section>

      <div className="dashboard-grid">
        <section className="dashboard-panel dashboard-priority">
          <div className="dashboard-section-head">
            <span><Route size={15} /> 后续候选队列</span>
            <button type="button" className="ghost icon-text" onClick={onOpenAssets}>
              全部资产 <ArrowRight size={14} />
            </button>
          </div>
          <div className="dashboard-asset-list">
            {topCDriveAssets.length === 0 && (
              <div className="dashboard-empty-line">
                <CheckCircle2 size={16} />
                当前没有可安全迁出的 C 盘候选。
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

        <section className="dashboard-panel dashboard-utility">
          <div className="dashboard-section-head">
            <span><Boxes size={15} /> 其他操作</span>
          </div>
          <div className="dashboard-actions">
            <button type="button" className="dashboard-action" onClick={() => onOpenCleanup(topCleanupAsset)} disabled={!topCleanupAsset}>
              <span><BrushCleaning size={16} /> 先做瘦身清理</span>
              <small>分析缓存、日志和临时目录。</small>
            </button>
            <button type="button" className="dashboard-action" onClick={onOpenTransactions}>
              <span><History size={16} /> 查看回滚事务</span>
              <small>{committedTransactions.length > 0 ? `${committedTransactions.length} 个事务可回滚。` : '暂无可回滚事务。'}</small>
            </button>
            <button type="button" className="dashboard-action dashboard-action-quiet" onClick={onScan} disabled={scanning}>
              <span>{scanning ? <RefreshCw size={16} className="spin" /> : <RefreshCw size={16} />} 重新扫描</span>
              <small>刷新资产与空间线索。</small>
            </button>
          </div>
          {blockedAssets.length > 0 && (
            <div className="dashboard-review-note">
              <AlertTriangle size={15} />
              {blockedAssets.length} 个资产暂不建议迁移，需要先核对阻断原因。
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="dashboard-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function estimateMigrationBytes(asset: SoftwareAsset) {
  return asset.migration.estimated_bytes > 0 ? asset.migration.estimated_bytes : asset.size_bytes;
}

function targetDriveLabel(path: string) {
  const trimmed = path.trim();
  const drive = trimmed.match(/^[a-z]:/i)?.[0].toUpperCase();
  return drive ? `${drive}\\ 目标目录` : trimmed;
}
