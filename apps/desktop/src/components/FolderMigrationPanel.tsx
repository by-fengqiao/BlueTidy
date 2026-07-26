import { open, save } from '@tauri-apps/plugin-dialog';
import { listen } from '@tauri-apps/api/event';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Route,
  Search,
  Download,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { isTauri } from '../env';
import { formatBytes } from '../format';
import { FolderUsageTree, pathKey } from './FolderUsageTree';
import { FolderTreemap } from './FolderTreemap';
import type {
  AdvisorReply,
  AiSettings,
  FolderUsageItem,
  FolderUsageScan,
  FolderScanProgress,
  FolderScanSnapshotSummary,
  MigrationPlan,
  SoftwareAsset,
} from '../types';

interface Props {
  targetRoot: string;
  ai?: AiSettings | null;
  variant?: 'analyze' | 'move';
  onTransactionsChanged: () => Promise<void>;
}

export function FolderMigrationPanel({ targetRoot, ai, variant = 'analyze', onTransactionsChanged }: Props) {
  const [scan, setScan] = useState<FolderUsageScan | null>(null);
  const [folder, setFolder] = useState<SoftwareAsset | null>(null);
  const [plan, setPlan] = useState<MigrationPlan | null>(null);
  const [explanation, setExplanation] = useState<AdvisorReply | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [treeScans, setTreeScans] = useState<Record<string, FolderUsageScan>>({});
  const [progress, setProgress] = useState<FolderScanProgress | null>(null);
  const [query, setQuery] = useState('');
  const [previousScan, setPreviousScan] = useState<FolderUsageScan | null>(null);
  const [snapshots, setSnapshots] = useState<FolderScanSnapshotSummary[]>([]);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState('');
  const [analysisView, setAnalysisView] = useState<'treemap' | 'ranking' | 'changes'>('treemap');
  const visibleItems = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return (scan?.items ?? [])
      .filter((item) => !normalized || item.name.toLowerCase().includes(normalized) || item.path.toLowerCase().includes(normalized))
      .slice(0, 100);
  }, [scan, query]);
  const changes = useMemo(() => {
    if (!scan || !previousScan || pathKey(scan.root) !== pathKey(previousScan.root)) return [];
    const before = new Map(previousScan.items.map((item) => [pathKey(item.path), item]));
    const current = new Map(scan.items.map((item) => [pathKey(item.path), item]));
    return Array.from(new Set([...before.keys(), ...current.keys()]))
      .map((key) => {
        const item = current.get(key) ?? before.get(key)!;
        return { item, delta: (current.get(key)?.allocated_bytes ?? 0) - (before.get(key)?.allocated_bytes ?? 0) };
      })
      .filter((entry) => entry.delta !== 0)
      .sort((left, right) => Math.abs(right.delta) - Math.abs(left.delta))
      .slice(0, 12);
  }, [scan, previousScan]);

  useEffect(() => {
    if (!isTauri) return undefined;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<FolderScanProgress>('folder-scan-progress', (event) => {
      if (!disposed) setProgress(event.payload);
    }).then((dispose) => {
      if (disposed) dispose();
      else unlisten = dispose;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const chooseScanRoot = async () => {
    setError(null);
    const picked = await open({ directory: true, multiple: false, title: '选择要分析的磁盘或文件夹' });
    if (typeof picked !== 'string') return;
    setHistory([]);
    setTreeScans({});
    setQuery('');
    setPreviousScan(null);
    setSnapshots([]);
    setSelectedSnapshotId('');
    setAnalysisView('treemap');
    await scanSelectedPath(picked, false, true);
  };

  const cancelScan = async () => {
    await api.cancelFolderScan();
  };

  const exportScan = async () => {
    if (!scan) return;
    const destination = await save({
      title: '导出当前目录扫描结果',
      defaultPath: 'bluetidy-folder-scan.csv',
      filters: [{ name: 'CSV 表格', extensions: ['csv'] }],
    });
    if (typeof destination !== 'string') return;
    setBusy('export');
    setError(null);
    try {
      await api.exportFolderScan(scan.root, destination);
    } catch (reason) {
      setError(`导出失败：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const chooseDirectFolder = async () => {
    setError(null);
    const picked = await open({ directory: true, multiple: false, title: '选择要迁移的文件夹' });
    if (typeof picked !== 'string') return;
    setBusy('choose');
    setPlan(null);
    try {
      setFolder(await api.registerFolderMigrationSource(picked));
    } catch (reason) {
      setError(`无法选择该目录：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const scanSelectedPath = async (path: string, remember = true, force = false) => {
    setBusy('scan');
    setError(null);
    setPlan(null);
    setFolder(null);
    setExplanation(null);
    setProgress(null);
    if (force && scan && pathKey(scan.root) === pathKey(path)) setPreviousScan(scan);
    try {
      const next = await api.scanFolderUsage(path, force);
      if (remember && scan?.root && scan.root !== next.root) setHistory((items) => [...items, scan.root]);
      setScan(next);
      setTreeScans((items) => ({ ...items, [pathKey(next.root)]: next }));
      const stored = await api.listFolderScanSnapshots(next.root);
      setSnapshots(stored);
      const comparison = stored.find((item, index) => index > 0 && item.complete);
      if (force && comparison) {
        setSelectedSnapshotId(comparison.id);
        setPreviousScan(await api.loadFolderScanSnapshot(comparison.id));
      }
    } catch (reason) {
      setError(`扫描失败：${String(reason)}`);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const chooseSnapshot = async (snapshotId: string) => {
    setSelectedSnapshotId(snapshotId);
    if (!snapshotId) {
      setPreviousScan(null);
      return;
    }
    setBusy('snapshot');
    setError(null);
    try {
      setPreviousScan(await api.loadFolderScanSnapshot(snapshotId));
      setAnalysisView('changes');
    } catch (reason) {
      setError(`快照读取失败：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const goBack = async () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory((items) => items.slice(0, -1));
    await scanSelectedPath(previous, false, false);
  };

  const loadTreeBranch = async (path: string) => {
    if (treeScans[pathKey(path)]) return;
    const next = await api.scanFolderUsage(path, false);
    setTreeScans((items) => ({ ...items, [pathKey(next.root)]: next }));
  };

  const selectForMigration = async (item: FolderUsageItem) => {
    if (item.kind !== 'folder') return;
    setBusy(`select:${item.path}`);
    setError(null);
    setPlan(null);
    try {
      setFolder(await api.registerFolderMigrationSource(item.path));
    } catch (reason) {
      setError(`无法选择该目录：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const explain = async (item: FolderUsageItem) => {
    if (item.kind !== 'folder') return;
    setBusy(`explain:${item.path}`);
    setError(null);
    try {
      const asset = await api.registerFolderMigrationSource(item.path);
      setFolder(asset);
      setExplanation(await api.advisorChat({
        asset,
        detail: null,
        prompt_id: 'risk_review',
        question: `解释目录 ${item.path} 的可能用途、迁移风险以及是否建议移动。不要假设已读取目录中的文件内容。`,
        ai: ai ?? null,
      }));
    } catch (reason) {
      setError(`解释失败：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const buildPlan = async () => {
    if (!folder || !targetRoot) return;
    setBusy('plan');
    setError(null);
    try {
      setPlan(await api.buildMigrationPlan(folder.id, targetRoot));
    } catch (reason) {
      setError(`预检失败：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  const execute = async () => {
    if (!plan || plan.blockers.length > 0) return;
    if (!window.confirm(`确认迁移文件夹“${plan.asset_name}”？\n\n${plan.source_path}\n→\n${plan.target_path}`)) return;
    setBusy('execute');
    setError(null);
    try {
      await api.executeMigration(plan);
      setPlan(null);
      await onTransactionsChanged();
    } catch (reason) {
      setError(`迁移失败：${String(reason)}`);
    } finally {
      setBusy(null);
    }
  };

  if (variant === 'move') {
    return (
      <section className="folder-governance" aria-labelledby="folder-move-title">
        <header className="folder-mode-hero">
          <div>
            <div className="eyebrow">DIRECT FOLDER MOVE</div>
            <h2 id="folder-move-title">直接迁移已知文件夹</h2>
            <p>适合你已经知道要搬哪个目录的情况。选择后先执行路径、空间和风险预检，再创建可回滚的目录联接。</p>
          </div>
          <button type="button" className="primary icon-text" onClick={chooseDirectFolder} disabled={busy === 'choose'}>
            <FolderOpen size={16} /> {busy === 'choose' ? '正在选择…' : '选择文件夹'}
          </button>
        </header>

        {!folder && (
          <div className="folder-mode-empty">
            <Route size={28} />
            <strong>选择一个具体的用户数据文件夹</strong>
            <span>不能迁移磁盘根目录、整个用户目录、整个 AppData、系统目录或已有链接。</span>
          </div>
        )}

        {folder && (
          <div className="folder-direct-grid">
            <section className="folder-ranking">
              <div className="folder-section-head"><div><span>迁移对象</span><small>用户明确选择</small></div></div>
              <div className="folder-selected">
                <span>文件夹</span>
                <strong>{folder.name}</strong>
                <code>{folder.install_location}</code>
                <p>{folder.migration.reason}</p>
                <button type="button" className="primary full icon-text" onClick={buildPlan} disabled={!targetRoot || busy === 'plan'}>
                  <Route size={15} /> {busy === 'plan' ? '正在预检…' : '生成迁移计划'}
                </button>
                {!targetRoot && <div className="warn-line"><AlertTriangle size={13} /> 请先在顶部选择迁移目标。</div>}
              </div>
            </section>

            <aside className="folder-inspector">
              <div className="folder-section-head"><div><span>预检结果</span><small>执行前确认</small></div></div>
              {!plan && <div className="folder-empty-line">生成计划后，这里会显示目标路径、预计体积、警告与阻断项。</div>}
              {plan && (
                <div className="folder-plan">
                  <div><span>源目录</span><code>{plan.source_path}</code></div>
                  <div><span>目标目录</span><code>{plan.target_path}</code></div>
                  <strong>{formatBytes(plan.estimated_bytes)}</strong>
                  {plan.warnings.map((item) => <div className="warn-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
                  {plan.blockers.map((item) => <div className="error-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
                  <button type="button" className="danger full icon-text" onClick={execute} disabled={busy === 'execute' || plan.blockers.length > 0}>
                    <Check size={15} /> {busy === 'execute' ? '正在迁移…' : '确认并迁移'}
                  </button>
                </div>
              )}
            </aside>
          </div>
        )}
        {error && <div className="rail-error" role="alert">{error}</div>}
      </section>
    );
  }

  return (
    <section className="folder-governance" aria-labelledby="folder-mode-title">
      <header className="folder-mode-hero">
        <div>
          <div className="eyebrow">FOLDER MODE</div>
          <h2 id="folder-mode-title">看清空间，再决定怎么处理</h2>
          <p>扫描磁盘或用户目录的第一层占用，解释陌生文件夹，并在确认后迁移。不会读取文件内容，也不会自动删除。</p>
        </div>
        <button type="button" className="primary icon-text" onClick={busy === 'scan' ? cancelScan : chooseScanRoot}>
          {busy === 'scan' ? <RefreshCw size={16} className="spin" /> : <FolderOpen size={16} />}
          {busy === 'scan' ? '取消扫描' : scan ? '更换扫描范围' : '选择扫描范围'}
        </button>
      </header>

      {busy === 'scan' && progress && (
        <section className="folder-scan-progress" role="status" aria-live="polite" aria-label="扫描进度">
          <RefreshCw size={18} className="spin" aria-hidden="true" />
          <div>
            <strong>正在建立完整目录树…</strong>
            <span title={progress.current_path}>{progress.current_path}</span>
          </div>
          <dl>
            <div><dt>文件</dt><dd>{progress.file_count.toLocaleString()}</dd></div>
            <div><dt>目录</dt><dd>{progress.directory_count.toLocaleString()}</dd></div>
            <div><dt>实际占用</dt><dd>{formatBytes(progress.allocated_bytes)}</dd></div>
            <div><dt>不可读取</dt><dd>{progress.unreadable_count.toLocaleString()}</dd></div>
          </dl>
        </section>
      )}

      {!scan && (
        <div className="folder-mode-empty">
          <HardDrive size={28} />
          <strong>从一个用户文件夹开始</strong>
          <span>可以选择 C:\、D:\ 等磁盘根目录，也可以选择 Downloads、Documents 或 AppData。</span>
        </div>
      )}

      {scan && (
        <>
          {scan.cancelled && <div className="warn-line"><AlertTriangle size={13} /> 扫描已取消，当前排行只包含取消前完成统计的项目。</div>}
          {!scan.complete && !scan.cancelled && <div className="warn-line"><AlertTriangle size={13} /> 扫描完成但存在无法读取的项目，容量不是完整磁盘总量。</div>}
          <div className="folder-scan-summary">
            <div><span>扫描范围</span><strong>{scan.root}</strong></div>
            <div><span>实际占用</span><strong>{formatBytes(scan.allocated_bytes)}</strong></div>
            <div><span>逻辑大小</span><strong>{formatBytes(scan.logical_bytes)}</strong></div>
            <div><span>文件 / 目录</span><strong>{scan.file_count.toLocaleString()} / {scan.directory_count.toLocaleString()}</strong></div>
            <div><span>扫描完整度</span><strong>{scan.complete ? '完整' : scan.cancelled ? '已取消' : `${scan.unreadable_count} 项受限`}</strong></div>
          </div>

          <div className="folder-toolbar" aria-label="磁盘分析工具栏">
            <button type="button" className="ghost icon-text" onClick={goBack} disabled={history.length === 0 || busy === 'scan'}>
              <ArrowLeft size={14} /> 返回上一级
            </button>
            <code title={scan.root}>{scan.root}</code>
            <label className="folder-search">
              <Search size={14} aria-hidden="true" />
              <span className="sr-only">搜索当前目录</span>
              <input name="folderFilter" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索名称或路径…" />
            </label>
            <label className="folder-snapshot-select">
              <span>比较快照</span>
              <select name="folderSnapshot" value={selectedSnapshotId} onChange={(event) => void chooseSnapshot(event.target.value)} disabled={busy === 'snapshot'}>
                <option value="">不比较</option>
                {snapshots.slice(1).map((snapshot) => (
                  <option key={snapshot.id} value={snapshot.id}>{formatSnapshotLabel(snapshot)}</option>
                ))}
              </select>
            </label>
            <button type="button" className="ghost icon-text" onClick={exportScan} disabled={busy === 'export'}>
              <Download size={14} aria-hidden="true" /> {busy === 'export' ? '正在导出…' : '导出 CSV'}
            </button>
            <button type="button" className="ghost icon-text" onClick={() => scanSelectedPath(scan.root, false, true)} disabled={busy === 'scan'}>
              <RefreshCw size={14} className={busy === 'scan' ? 'spin' : undefined} /> 重新扫描
            </button>
          </div>

          <div className="folder-mode-grid">
            <section className="folder-tree-panel" aria-label="文件树">
              <div className="folder-section-head">
                <div><span>目录树</span><small>按父目录占用从大到小</small></div>
                <span>占比 · 大小 · 项目</span>
              </div>
              <FolderUsageTree scan={treeScans[pathKey(scan.root)] ?? scan} scans={treeScans}
                selectedPath={folder?.install_location ?? undefined} onLoad={loadTreeBranch} onSelect={selectForMigration} />
            </section>
            <section className="folder-analysis-panel" aria-label="空间分析视图">
              <div className="folder-section-head">
                <div><span>空间分析</span><small>在矩形图、排行与快照变化之间切换</small></div>
                <span>{formatBytes(scan.allocated_bytes)}</span>
              </div>
              <div className="folder-view-tabs" role="tablist" aria-label="分析视图">
                <button type="button" role="tab" aria-selected={analysisView === 'treemap'} className={analysisView === 'treemap' ? 'active' : ''} onClick={() => setAnalysisView('treemap')}>矩形图</button>
                <button type="button" role="tab" aria-selected={analysisView === 'ranking'} className={analysisView === 'ranking' ? 'active' : ''} onClick={() => setAnalysisView('ranking')}>占用排行</button>
                <button type="button" role="tab" aria-selected={analysisView === 'changes'} className={analysisView === 'changes' ? 'active' : ''} onClick={() => setAnalysisView('changes')}>快照变化</button>
              </div>

              {analysisView === 'treemap' && <FolderTreemap scan={scan} onSelect={selectForMigration} />}

              {analysisView === 'ranking' && (
                <div className="folder-ranking-list">
                  {visibleItems.length === 0 && <div className="folder-empty-line">没有匹配的项目。</div>}
                  {visibleItems.map((item, index) => {
                    const risk = folderRisk(item);
                    const percent = scan.total_bytes > 0 ? Math.max(2, (item.bytes / scan.total_bytes) * 100) : 0;
                    return (
                      <article className="folder-usage-row" key={item.path}>
                        <span className="folder-usage-rank">{index + 1}</span>
                        <span className="folder-usage-icon">{item.kind === 'folder' ? <Folder size={16} /> : <File size={16} />}</span>
                        <span className="folder-usage-copy">
                          <strong>{item.name}</strong>
                          <small title={item.path}>{item.path}</small>
                          <span className="folder-usage-bar"><i style={{ width: `${percent}%` }} /></span>
                        </span>
                        <span className="folder-usage-meta">
                          <strong>{formatBytes(item.bytes)}</strong>
                          <small className={`folder-risk folder-risk-${risk.tone}`}>{item.unreadable_count > 0 ? `${item.unreadable_count} 项受限` : risk.label}</small>
                        </span>
                        <span className="folder-usage-actions">
                          <button type="button" className="ghost" onClick={() => scanSelectedPath(item.path)} disabled={item.kind !== 'folder' || busy === 'scan'}>进入 <ChevronRight size={14} /></button>
                          <button type="button" className="ghost" onClick={() => explain(item)} disabled={item.kind !== 'folder' || busy === `explain:${item.path}`}><Bot size={14} /> 解释</button>
                          <button type="button" className="ghost" onClick={() => selectForMigration(item)} disabled={item.kind !== 'folder' || busy === `select:${item.path}`}>迁移 <ChevronRight size={14} /></button>
                        </span>
                      </article>
                    );
                  })}
                </div>
              )}

              {analysisView === 'changes' && (
                previousScan ? (
                  <div className="folder-change-list">
                    {changes.length === 0 && <div className="folder-empty-line">所选快照与当前层级没有容量变化。</div>}
                    {changes.map(({ item, delta }) => (
                      <div key={item.path} className={delta > 0 ? 'grew' : 'shrunk'}>
                        <span title={item.path}>{item.name}</span>
                        <strong>{delta > 0 ? '+' : '−'}{formatBytes(Math.abs(delta))}</strong>
                      </div>
                    ))}
                  </div>
                ) : <div className="folder-empty-line">从顶部选择一个历史快照进行比较。</div>
              )}
            </section>

            <aside className="folder-inspector">
              <div className="folder-section-head"><div><span>目录判断</span><small>本地规则或 AI 增强</small></div></div>
              {!folder && <div className="folder-empty-line">选择排行中的文件夹，查看解释或生成迁移计划。</div>}
              {folder && (
                <div className="folder-selected">
                  <span>当前目录</span>
                  <strong>{folder.name}</strong>
                  <code>{folder.install_location}</code>
                  <p>{explanation?.summary ?? folder.migration.reason}</p>
                  <span className="reply-mode">{explanation?.mode.startsWith('ai:') ? 'AI 增强' : '本地安全规则'}</span>
                  <button type="button" className="primary full icon-text" onClick={buildPlan} disabled={!targetRoot || busy === 'plan'}>
                    <Route size={15} /> {busy === 'plan' ? '正在预检…' : '生成迁移计划'}
                  </button>
                  {!targetRoot && <div className="warn-line"><AlertTriangle size={13} /> 请先在顶部选择迁移目标。</div>}
                </div>
              )}

              {plan && (
                <div className="folder-plan">
                  <div><span>源目录</span><code>{plan.source_path}</code></div>
                  <div><span>目标目录</span><code>{plan.target_path}</code></div>
                  <strong>{formatBytes(plan.estimated_bytes)}</strong>
                  {plan.warnings.map((item) => <div className="warn-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
                  {plan.blockers.map((item) => <div className="error-line" key={item}><AlertTriangle size={13} /> {item}</div>)}
                  <button type="button" className="danger full icon-text" onClick={execute} disabled={busy === 'execute' || plan.blockers.length > 0}>
                    <Check size={15} /> {busy === 'execute' ? '正在迁移…' : '确认并迁移'}
                  </button>
                </div>
              )}
            </aside>
          </div>
          {scan.issues.length > 0 && (
            <details className="folder-issues">
              <summary>查看无法读取的项目（显示前 {scan.issues.length} 项）</summary>
              <ul>{scan.issues.map((issue) => <li key={`${issue.path}:${issue.message}`}><code>{issue.path}</code><span>{issue.message}</span></li>)}</ul>
            </details>
          )}
        </>
      )}

      {error && <div className="rail-error" role="alert">{error}</div>}
    </section>
  );
}

function folderRisk(item: FolderUsageItem) {
  const name = item.name.toLowerCase();
  if (name.includes('temp') || name.includes('cache') || name.includes('log')) return { label: '可分析', tone: 'safe' };
  if (name.includes('microsoft') || name.includes('windows') || name.includes('system')) return { label: '谨慎', tone: 'danger' };
  return { label: item.kind === 'folder' ? '需确认' : '普通文件', tone: 'caution' };
}

function formatSnapshotLabel(snapshot: FolderScanSnapshotSummary) {
  const date = new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(snapshot.created_at_ms));
  return `${date} · ${formatBytes(snapshot.allocated_bytes)}${snapshot.complete ? '' : ' · 不完整'}`;
}
