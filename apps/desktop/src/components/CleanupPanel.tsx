import clsx from 'clsx';
import {
  AlertTriangle,
  BrushCleaning,
  Check,
  ClipboardCheck,
  FileSearch,
  RefreshCw,
  Shield,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { cleanupKindLabel, formatBytes, formatTime } from '../format';
import type { CleanupPlan, CleanupResult, SoftwareAsset } from '../types';

interface Props {
  asset: SoftwareAsset | null;
}

export function CleanupPanel({ asset }: Props) {
  const [plan, setPlan] = useState<CleanupPlan | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setPlan(null);
    setSelectedIds([]);
    setResult(null);
    setErr(null);
  }, [asset?.id]);

  const selectedBytes = useMemo(() => {
    return (plan?.candidates ?? [])
      .filter((item) => selectedIds.includes(item.id))
      .reduce((sum, item) => sum + item.estimated_bytes, 0);
  }, [plan, selectedIds]);

  const analysisOnlyCount = useMemo(
    () => (plan?.candidates ?? []).filter((item) => item.action === 'analyze_only').length,
    [plan],
  );

  const cleanupState = useMemo(() => {
    if (result) return { label: '已完成', value: formatBytes(result.removed_bytes) };
    if (plan) return { label: '可释放', value: formatBytes(plan.total_bytes) };
    return { label: '等待分析', value: '-' };
  }, [plan, result]);

  const buildPlan = async () => {
    if (!asset) return;
    setBusy('plan');
    setErr(null);
    setResult(null);
    try {
      const next = await api.buildCleanupPlan(asset.id);
      setPlan(next);
      setSelectedIds(next.candidates.filter((item) => item.default_selected).map((item) => item.id));
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(null);
    }
  };

  const toggle = (id: string) => {
    setSelectedIds((current) => (
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
    ));
  };

  const selectAll = () => {
    setSelectedIds((plan?.candidates ?? [])
      .filter((item) => item.action !== 'analyze_only')
      .map((item) => item.id));
  };

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const execute = async () => {
    if (!asset || !plan || selectedIds.length === 0 || plan.blockers.length > 0) return;
    const recycleCount = plan.candidates
      .filter((item) => selectedIds.includes(item.id) && item.action === 'move_to_recycle_bin')
      .length;
    const recycleHint = recycleCount > 0
      ? `\n\n其中 ${recycleCount} 项附属文档将移入 Windows 回收站，可手动恢复。`
      : '';
    const ok = window.confirm(`清理 ${asset.name}：${formatBytes(selectedBytes)}？${recycleHint}`);
    if (!ok) return;
    setBusy('execute');
    setErr(null);
    try {
      const next = await api.executeCleanup(asset.id, selectedIds);
      setResult(next);
      await buildPlan();
      setResult(next);
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(null);
    }
  };

  if (!asset) {
    return (
      <section className="cleanup-main empty-state">
        <BrushCleaning size={34} />
        <h2>瘦身清理</h2>
        <p>扫描后选择一个软件资产。</p>
      </section>
    );
  }

  return (
    <section className="cleanup-main cleanup-workbench">
      <div className="cleanup-board">
        <div className="cleanup-copy">
          <div className="eyebrow">CLEANUP PLAN</div>
          <h2>清理可识别内容</h2>
          <p>缓存、日志与临时目录可默认处理；文档需逐项确认，语言包仅分析。</p>
        </div>
        <div className="cleanup-total cleanup-total-large">
          <span>{cleanupState.label}</span>
          <strong>{cleanupState.value}</strong>
        </div>
      </div>

      <div className="cleanup-command-row">
        <button type="button" className="primary icon-text" onClick={buildPlan} disabled={busy === 'plan'}>
          {busy === 'plan' ? <RefreshCw size={14} className="spin" /> : <FileSearch size={14} />}
          {busy === 'plan' ? '分析中' : '分析'}
        </button>
        <button type="button" className="ghost icon-text" onClick={selectAll} disabled={!plan || plan.candidates.length === 0}>
          <ClipboardCheck size={14} /> 全选
        </button>
        <button type="button" className="ghost icon-text" onClick={clearSelection} disabled={selectedIds.length === 0}>
          <Shield size={14} /> 清空
        </button>
      </div>

      <div className="detail-grid cleanup-metrics">
        <Metric label="候选项" value={plan ? `${plan.candidates.length} 项` : '-'} />
        <Metric label="已选择" value={`${selectedIds.length} 项`} />
        <Metric label="选中体积" value={formatBytes(selectedBytes)} />
        <Metric label="仅分析" value={plan ? `${analysisOnlyCount} 项` : '-'} />
      </div>

      {plan?.blockers.map((item) => (
        <div className="error-line" key={item}><AlertTriangle size={13} /> {item}</div>
      ))}

      {plan && plan.candidates.length > 0 && (
        <div className="governance-card cleanup-card">
          <div className="card-title"><Trash2 size={15} /> 清理候选</div>
          <div className="cleanup-list">
            {plan.candidates.map((candidate) => {
              const analysisOnly = candidate.action === 'analyze_only';
              return (
              <label className={clsx('cleanup-row', analysisOnly && 'cleanup-analysis-only')} key={candidate.id}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(candidate.id)}
                  disabled={analysisOnly}
                  onChange={() => toggle(candidate.id)}
                />
                <span className={clsx('cleanup-kind', `cleanup-${candidate.kind}`)}>
                  {cleanupKindLabel(candidate.kind)}
                </span>
                <span className="cleanup-info">
                  <strong>{candidate.label}</strong>
                  <code>{candidate.path}</code>
                  <small>{candidate.confidence.reasons[0]}</small>
                  <small>{candidate.warnings[0]}</small>
                </span>
                <span className="cleanup-size">{formatBytes(candidate.estimated_bytes)}</span>
              </label>
              );
            })}
          </div>
          <div className="plan-meta">
            <span>已选择 {selectedIds.length} 项</span>
            <span>{formatBytes(selectedBytes)}</span>
          </div>
          <button
            type="button"
            className="danger full"
            onClick={execute}
            disabled={busy === 'execute' || selectedIds.length === 0 || plan.blockers.length > 0}
          >
            <Check size={14} /> {busy === 'execute' ? '处理中' : '清理已选项'}
          </button>
        </div>
      )}

      {plan && plan.candidates.length === 0 && plan.blockers.length === 0 && (
        <div className="governance-card">
          <div className="card-title"><Check size={15} /> 未发现可清理项</div>
          <p>没有命中可安全处理的缓存、日志、临时文件或附属文档。</p>
        </div>
      )}

      {result && (
        <div className="governance-card cleanup-result">
          <div className="card-title"><Check size={15} /> 清理结果</div>
          <div className="big-state support-safe">{formatBytes(result.removed_bytes)}</div>
          <p>{formatTime(result.completed_at)} 完成，成功 {result.items.filter((item) => item.removed).length} 项。</p>
          {result.recovery_note && <p className="muted">{result.recovery_note}</p>}
        </div>
      )}

      {err && <div className="rail-error" role="status" aria-live="polite">{err}</div>}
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
