import clsx from 'clsx';
import {
  AlertTriangle,
  BrushCleaning,
  CheckCircle2,
  ListChecks,
  Play,
  RefreshCw,
  Route,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../api';
import { formatBytes, supportLabel } from '../format';
import type { CleanupPlan, MigrationPlan, SoftwareAsset } from '../types';

type BatchMode = 'migration' | 'cleanup';
type BatchStatus = 'queued' | 'checking' | 'ready' | 'running' | 'done' | 'failed' | 'skipped';

interface BatchItem {
  id: string;
  asset: SoftwareAsset;
  mode: BatchMode;
  status: BatchStatus;
  message: string;
  bytes: number;
  plan?: MigrationPlan;
  cleanupPlan?: CleanupPlan;
}

interface Props {
  assets: SoftwareAsset[];
  targetRoot: string;
  onTransactionsChanged: () => Promise<void>;
}

export function BatchPanel({ assets, targetRoot, onTransactionsChanged }: Props) {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [busy, setBusy] = useState(false);

  const stats = useMemo(() => {
    return items.reduce(
      (acc, item) => {
        acc.total += 1;
        acc[item.status] += 1;
        if (item.status === 'ready' || item.status === 'done') acc.bytes += item.bytes;
        return acc;
      },
      { total: 0, queued: 0, checking: 0, ready: 0, running: 0, done: 0, failed: 0, skipped: 0, bytes: 0 },
    );
  }, [items]);

  const createMigrationQueue = () => {
    setItems(assets.map((asset) => ({
      id: `${asset.id}:migration`,
      asset,
      mode: 'migration',
      status: asset.migration.support === 'blocked' ? 'skipped' : 'queued',
      message: asset.migration.support === 'blocked' ? asset.migration.reason : '等待预检',
      bytes: asset.migration.estimated_bytes || asset.size_bytes,
    })));
  };

  const createCleanupQueue = () => {
    setItems(assets.map((asset) => ({
      id: `${asset.id}:cleanup`,
      asset,
      mode: 'cleanup',
      status: asset.install_location ? 'queued' : 'skipped',
      message: asset.install_location ? '等待分析清理项' : '缺少安装目录',
      bytes: 0,
    })));
  };

  const preflight = async () => {
    setBusy(true);
    try {
      for (const item of items) {
        if (item.status !== 'queued') continue;
        patchItem(item.id, { status: 'checking', message: '预检中' });
        try {
          if (item.mode === 'migration') {
            if (!targetRoot) {
              patchItem(item.id, { status: 'failed', message: '未设置迁移目标' });
              continue;
            }
            const plan = await api.buildMigrationPlan(item.asset.id, targetRoot);
            if (plan.blockers.length > 0) {
              patchItem(item.id, { status: 'failed', message: plan.blockers.join('；'), plan });
              continue;
            }
            patchItem(item.id, {
              status: 'ready',
              message: plan.warnings[0] ?? '可执行迁移',
              bytes: plan.estimated_bytes,
              plan,
            });
          } else {
            const cleanupPlan = await api.buildCleanupPlan(item.asset.id);
            if (cleanupPlan.blockers.length > 0) {
              patchItem(item.id, { status: 'failed', message: cleanupPlan.blockers.join('；'), cleanupPlan });
              continue;
            }
            if (cleanupPlan.candidates.length === 0) {
              patchItem(item.id, { status: 'skipped', message: '没有命中可清理项', cleanupPlan });
              continue;
            }
            patchItem(item.id, {
              status: 'ready',
              message: `${cleanupPlan.candidates.length} 个清理候选`,
              bytes: cleanupPlan.total_bytes,
              cleanupPlan,
            });
          }
        } catch (error) {
          patchItem(item.id, { status: 'failed', message: String(error) });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const execute = async () => {
    setBusy(true);
    try {
      for (const item of items) {
        const current = getItem(item.id);
        if (!current || current.status !== 'ready') continue;
        patchItem(current.id, { status: 'running', message: '执行中' });
        try {
          if (current.mode === 'migration' && current.plan) {
            await api.executeMigration(current.plan);
            patchItem(current.id, { status: 'done', message: '迁移完成' });
            await onTransactionsChanged();
          } else if (current.mode === 'cleanup' && current.cleanupPlan) {
            const ids = current.cleanupPlan.candidates
              .filter((candidate) => candidate.default_selected && candidate.action !== 'analyze_only')
              .map((candidate) => candidate.id);
            if (ids.length === 0) {
              patchItem(current.id, { status: 'skipped', message: '没有可默认执行的安全清理项' });
              continue;
            }
            const result = await api.executeCleanup(current.asset.id, ids);
            patchItem(current.id, { status: 'done', message: `已清理 ${formatBytes(result.removed_bytes)}`, bytes: result.removed_bytes });
            await onTransactionsChanged();
          }
        } catch (error) {
          patchItem(current.id, { status: 'failed', message: String(error) });
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const patchItem = (id: string, patch: Partial<BatchItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const getItem = (id: string) => items.find((item) => item.id === id);

  return (
    <section className="batch-main">
      <div className="batch-board">
        <div className="batch-copy">
          <div className="eyebrow">BATCH QUEUE</div>
          <h2>批量治理队列</h2>
          <p>从左侧多选资产后生成队列。队列会先逐项预检，再串行执行迁移或瘦身。</p>
        </div>
        <div className="batch-total">
          <span>预计处理</span>
          <strong>{formatBytes(stats.bytes)}</strong>
        </div>
      </div>

      <div className="batch-command-row">
        <button type="button" className="primary icon-text" onClick={createMigrationQueue} disabled={busy || assets.length === 0}>
          <Route size={14} /> 迁移队列
        </button>
        <button type="button" className="ghost icon-text" onClick={createCleanupQueue} disabled={busy || assets.length === 0}>
          <BrushCleaning size={14} /> 瘦身队列
        </button>
        <button type="button" className="ghost icon-text" onClick={preflight} disabled={busy || items.every((item) => item.status !== 'queued')}>
          {busy ? <RefreshCw size={14} className="spin" /> : <ListChecks size={14} />} 预检
        </button>
        <button type="button" className="danger icon-text" onClick={execute} disabled={busy || items.every((item) => item.status !== 'ready')}>
          <Play size={14} /> 执行
        </button>
        <button type="button" className="ghost icon-text" onClick={() => setItems([])} disabled={busy || items.length === 0}>
          <Trash2 size={14} /> 清空
        </button>
      </div>

      <div className="detail-grid batch-metrics">
        <Metric label="已选择" value={`${assets.length} 个`} />
        <Metric label="队列" value={`${stats.total} 项`} />
        <Metric label="可执行" value={`${stats.ready} 项`} />
        <Metric label="完成" value={`${stats.done} 项`} />
      </div>

      <div className="governance-card batch-list-card">
        <div className="card-title"><ListChecks size={15} /> 队列明细</div>
        <div className="batch-list" aria-live="polite">
          {items.length === 0 && (
            <div className="empty-line">先在左侧资产库多选软件，再生成迁移或瘦身队列。</div>
          )}
          {items.map((item) => (
            <div className={clsx('batch-row', `batch-${item.status}`)} key={item.id}>
              <span className="batch-status-icon">{statusIcon(item.status)}</span>
              <span className="batch-info">
                <strong>{item.asset.name}</strong>
                <small>{item.mode === 'migration' ? `迁移 · ${supportLabel(item.asset.migration.support)}` : '瘦身清理'}</small>
              </span>
              <span className="batch-message">{item.message}</span>
              <span className="batch-size">{formatBytes(item.bytes)}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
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

function statusIcon(status: BatchStatus) {
  if (status === 'done') return <CheckCircle2 size={15} />;
  if (status === 'failed' || status === 'skipped') return <AlertTriangle size={15} />;
  if (status === 'checking' || status === 'running') return <RefreshCw size={15} className="spin" />;
  return <ListChecks size={15} />;
}
