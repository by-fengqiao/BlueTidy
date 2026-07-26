import clsx from 'clsx';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  HardDrive,
  History,
  MapPinned,
  RotateCcw,
  Route,
  Shield,
  Undo2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../api';
import { formatBytes, formatTime, supportLabel } from '../format';
import type { MigrationPlan, MigrationTransaction, SoftwareAsset } from '../types';

interface Props {
  asset: SoftwareAsset | null;
  targetRoot: string;
  transactions: MigrationTransaction[];
  onTransactionsChanged: () => Promise<void>;
  variant?: 'rail' | 'main' | 'transactions';
  transactionScope?: 'all' | 'apps' | 'folders';
}

export function GovernancePanel({ asset, targetRoot, transactions, onTransactionsChanged, variant = 'rail', transactionScope = 'all' }: Props) {
  const [plan, setPlan] = useState<MigrationPlan | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const selectedTransactions = useMemo(
    () => {
      const scoped = transactions.filter((item) => (
        transactionScope === 'all'
        || (transactionScope === 'folders' ? item.asset_id.startsWith('folder-') : !item.asset_id.startsWith('folder-'))
      ));
      const items = scoped.filter((item) => variant === 'transactions' || !asset || item.asset_id === asset.id);
      return items.slice(0, variant === 'transactions' ? 30 : 6);
    },
    [asset, transactionScope, transactions, variant],
  );

  const cDrive = Boolean(asset?.on_system_drive);
  const targetDrive = driveLabel(targetRoot);
  const sourceDrive = driveLabel(asset?.install_location ?? '');
  const txStats = useMemo(() => {
    return transactions.filter((tx) => (
      transactionScope === 'all'
      || (transactionScope === 'folders' ? tx.asset_id.startsWith('folder-') : !tx.asset_id.startsWith('folder-'))
    )).reduce(
      (acc, tx) => {
        acc.total += 1;
        acc[tx.status] += 1;
        return acc;
      },
      { total: 0, pending: 0, committed: 0, rolled_back: 0, failed: 0 },
    );
  }, [transactionScope, transactions]);

  const buildPlan = async () => {
    if (!asset) return;
    setBusy('plan');
    setErr(null);
    try {
      setPlan(await api.buildMigrationPlan(asset.id, targetRoot));
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(null);
    }
  };

  const execute = async () => {
    if (!plan || plan.blockers.length > 0) return;
    const ok = window.confirm(`确认迁移 ${plan.asset_name}？\n\n${plan.source_path}\n->\n${plan.target_path}`);
    if (!ok) return;
    setBusy('execute');
    setErr(null);
    try {
      await api.executeMigration(plan);
      setPlan(null);
      await onTransactionsChanged();
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(null);
    }
  };

  const rollback = async (tx: MigrationTransaction) => {
    const ok = window.confirm(`确认回滚 ${tx.asset_name}？`);
    if (!ok) return;
    setBusy(tx.id);
    setErr(null);
    try {
      await api.rollbackTransaction(tx.id);
      await onTransactionsChanged();
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={clsx('governance', variant !== 'rail' && 'governance-main', variant === 'transactions' && 'transactions-main')}>
      <div className={clsx('rail-head', variant !== 'rail' && 'main-section-head')}>
        <span>{variant === 'transactions' ? '事务回滚' : 'C 盘迁移'}</span>
        <span className="muted">{transactions.length} 事务</span>
      </div>

      {variant === 'transactions' && (
        <div className="transaction-board">
          <div className="transaction-copy">
            <div className="eyebrow">ROLLBACK CENTER</div>
            <h2>回滚中心</h2>
            <p>仅可回滚已提交事务。</p>
          </div>
          <div className="detail-grid transaction-metrics">
            <Metric label="全部事务" value={`${txStats.total} 项`} />
            <Metric label="可回滚" value={`${txStats.committed} 项`} />
            <Metric label="已回滚" value={`${txStats.rolled_back} 项`} />
            <Metric label="失败" value={`${txStats.failed} 项`} />
          </div>
        </div>
      )}

      {variant !== 'transactions' && <div className={clsx('migration-board', cDrive ? 'migration-cdrive' : 'migration-secondary')}>
        {asset ? (
          <>
            <div className="migration-copy">
              <div className="eyebrow">C DRIVE RELIEF</div>
              <h2>{cDrive ? '优先迁出' : '非 C 盘资产'}</h2>
              <p>{cDrive ? asset.migration.reason : '不会直接释放 C 盘空间。'}</p>
            </div>
            <div className="drive-flow">
              <span><HardDrive size={14} /> {sourceDrive || '未知'}</span>
              <ArrowRight size={16} />
              <span><MapPinned size={14} /> {targetDrive || '未设置'}</span>
            </div>
            <div className="detail-grid migration-metrics">
              <Metric label="预计释放" value={cDrive ? formatBytes(asset.size_bytes) : '0 B'} />
              <Metric label="软件体积" value={formatBytes(asset.size_bytes)} />
              <Metric label="支持状态" value={supportLabel(asset.migration.support)} />
              <Metric label="目标盘" value={targetDrive || '未设置'} />
            </div>
            <button
              type="button"
              className="primary full"
              disabled={!targetRoot || busy === 'plan' || asset.migration.support === 'blocked'}
              onClick={buildPlan}
            >
              <Route size={14} /> {busy === 'plan' ? '生成中' : '生成计划'}
            </button>
          </>
        ) : (
          <p>等待选择资产。</p>
        )}
      </div>}

      {plan && (
        <div className="governance-card plan-card migration-plan-card">
          <div className="card-title"><Check size={15} /> 迁移计划</div>
          <div className="plan-paths">
            <span>源</span>
            <code>{plan.source_path}</code>
            <span>目标</span>
            <code>{plan.target_path}</code>
          </div>
          <div className="plan-meta">
            <span>{formatBytes(plan.estimated_bytes)}</span>
            <span>{plan.requires_admin ? '需要管理员权限' : '普通权限'}</span>
          </div>
          {asset && !asset.on_system_drive && (
            <div className="warn-line"><AlertTriangle size={13} /> 源路径不在 C 盘。</div>
          )}
          {plan.warnings.map((item) => <div className="warn-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
          {plan.blockers.map((item) => <div className="error-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
          <button
            type="button"
            className="danger full"
            onClick={execute}
            disabled={busy === 'execute' || plan.blockers.length > 0}
          >
            <Check size={14} /> {busy === 'execute' ? '迁移中' : '执行迁移'}
          </button>
        </div>
      )}

      <div className={clsx('governance-card', variant === 'transactions' && 'transaction-list-card')}>
        <div className="card-title"><History size={15} /> {variant === 'transactions' ? '全部事务' : '最近事务'}</div>
        <div className="tx-list">
          {selectedTransactions.length === 0 && <div className="empty-line">暂无事务</div>}
          {selectedTransactions.map((tx) => (
            <div className={clsx('tx-row', `tx-${tx.status}`)} key={tx.id}>
              <div>
                <strong>{tx.asset_name}</strong>
                <span>{formatTime(tx.updated_at)} · {transactionStatusLabel(tx.status)}</span>
                {variant === 'transactions' && <code>{tx.source_path}{' -> '}{tx.target_path}</code>}
              </div>
              <button
                type="button"
                className="icon-action"
                title="回滚事务"
                aria-label={`回滚 ${tx.asset_name}`}
                disabled={tx.status !== 'committed' || busy === tx.id}
                onClick={() => rollback(tx)}
              >
                {busy === tx.id ? <RotateCcw size={14} /> : <Undo2 size={14} />}
              </button>
            </div>
          ))}
        </div>
      </div>

      {err && <div className="rail-error" role="status" aria-live="polite">{err}</div>}
    </div>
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

function driveLabel(path: string): string {
  const match = path.trim().match(/^([a-zA-Z]:)/);
  return match ? match[1].toUpperCase() : '';
}

function transactionStatusLabel(status: string): string {
  return {
    pending: '待提交',
    committed: '可回滚',
    rolled_back: '已回滚',
    failed: '失败',
  }[status] ?? status;
}
