import { open } from '@tauri-apps/plugin-dialog';
import clsx from 'clsx';
import {
  Bot,
  Boxes,
  BrushCleaning,
  ChevronRight,
  Folder,
  History,
  LayoutDashboard,
  ListChecks,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Route,
  ScanLine,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { isTauri } from './env';
import { formatBytes } from './format';
import { loadSettings, saveSettings, type AppSettings } from './settings';
import { AdvisorPanel } from './components/AdvisorPanel';
import { AssetQuickActions, AssetTable } from './components/AssetTable';
import { BatchPanel } from './components/BatchPanel';
import { CleanupPanel } from './components/CleanupPanel';
import { DashboardPanel } from './components/DashboardPanel';
import { GovernancePanel } from './components/GovernancePanel';
import { Logo } from './components/Logo';
import { SettingsModal } from './components/SettingsModal';
import type { AssetDetail, ScanResult, SoftwareAsset, SupportFilter, MigrationTransaction } from './types';

type FocusView = 'dashboard' | 'assets' | 'cleanup' | 'migration' | 'batch' | 'transactions';

type FocusItem = {
  id: FocusView;
  label: string;
  desc: string;
  icon: typeof Boxes;
};

const focusItemsZh: FocusItem[] = [
  { id: 'dashboard', label: '首页', desc: '概览', icon: LayoutDashboard },
  { id: 'assets', label: '资产', desc: '证据', icon: Boxes },
  { id: 'cleanup', label: '瘦身', desc: '缓存', icon: BrushCleaning },
  { id: 'migration', label: '迁移', desc: '计划', icon: Route },
  { id: 'batch', label: '批量', desc: '队列', icon: ListChecks },
  { id: 'transactions', label: '回滚', desc: '事务', icon: History },
];

const focusItemsEn: FocusItem[] = [
  { id: 'dashboard', label: 'Home', desc: 'Overview', icon: LayoutDashboard },
  { id: 'assets', label: 'Assets', desc: 'Evidence', icon: Boxes },
  { id: 'cleanup', label: 'Slim', desc: 'Cache', icon: BrushCleaning },
  { id: 'migration', label: 'Move', desc: 'Plan', icon: Route },
  { id: 'batch', label: 'Batch', desc: 'Queue', icon: ListChecks },
  { id: 'transactions', label: 'Rollback', desc: 'History', icon: History },
];

interface ScanDelta {
  added: number;
  removed: number;
  changed: number;
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [selected, setSelected] = useState<SoftwareAsset | null>(null);
  const [detail, setDetail] = useState<AssetDetail | null>(null);
  const [transactions, setTransactions] = useState<MigrationTransaction[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SupportFilter>('all');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [focusView, setFocusView] = useState<FocusView>('dashboard');
  const [aiOpen, setAiOpen] = useState(true);
  const [menuCollapsed, setMenuCollapsed] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [scanDelta, setScanDelta] = useState<ScanDelta | null>(null);
  const [scanReminder, setScanReminder] = useState<string | null>(null);

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (scan?.assets ?? []).filter((asset) => {
      const matchesFilter = filter === 'all' || asset.migration.support === filter;
      const haystack = [
        asset.name,
        asset.publisher ?? '',
        asset.version ?? '',
        asset.install_location ?? '',
        asset.sources.join(' '),
      ].join(' ').toLowerCase();
      return matchesFilter && (!q || haystack.includes(q));
    });
  }, [scan?.assets, filter, query]);

  const totalBytes = useMemo(() => (
    (scan?.assets ?? []).reduce((sum, item) => sum + item.size_bytes, 0)
  ), [scan?.assets]);

  const batchAssets = useMemo(() => {
    const ids = new Set(batchIds);
    return (scan?.assets ?? []).filter((asset) => ids.has(asset.id));
  }, [batchIds, scan?.assets]);

  const currentView = viewMeta(focusView, settings.locale);
  const focusItems = settings.locale === 'en-US' ? focusItemsEn : focusItemsZh;

  useEffect(() => {
    refreshTransactions();
    api.loadSettings()
      .then((value) => {
        setSettings(value);
        saveSettings(value);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setScanReminder(scanReminderText(settings.reminderHours));
    }, 60_000);
    setScanReminder(scanReminderText(settings.reminderHours));
    return () => window.clearInterval(timer);
  }, [settings.reminderHours, scan?.scanned_at]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    api.getAssetDetail(selected.id)
      .then((value) => { if (!cancelled) setDetail(value); })
      .catch((error) => { if (!cancelled) setErr(String(error)); });
    return () => { cancelled = true; };
  }, [selected?.id]);

  const runScan = async () => {
    setBusy(true);
    setErr(null);
    try {
      const next = await api.scanAssets();
      setScanDelta(scan ? buildScanDelta(scan.assets, next.assets) : null);
      setScan(next);
      setSelected(next.assets[0] ?? null);
      setBatchIds((current) => current.filter((id) => next.assets.some((asset) => asset.id === id)));
      localStorage.setItem('bluetidy.lastScanAt', new Date().toISOString());
      setScanReminder(null);
      setFocusView('dashboard');
      await refreshTransactions();
    } catch (error) {
      setErr(String(error));
    } finally {
      setBusy(false);
    }
  };

  const pickTarget = async () => {
    if (!isTauri) {
      const value = window.prompt('目标目录', settings.targetRoot || 'D:\\BlueTidy-Moved');
      if (value !== null) updateSettings({ ...settings, targetRoot: value });
      return;
    }
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === 'string') updateSettings({ ...settings, targetRoot: picked });
  };

  const updateSettings = (next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    api.saveSettings(next).catch((error) => setErr(String(error)));
    setShowSettings(false);
  };

  async function refreshTransactions() {
    try {
      setTransactions(await api.listTransactions());
    } catch {
      setTransactions([]);
    }
  }

  return (
    <div className={clsx('app-shell', !aiOpen && 'ai-collapsed', menuCollapsed && 'menu-collapsed')}>
      <header className="app-header">
        <div className="brand-block">
          <Logo size={34} />
          <div>
            <strong>BlueTidy</strong>
            <span>{settings.locale === 'en-US' ? 'Software move and cleanup' : '软件搬家与清理'}</span>
          </div>
        </div>

        <div className="scan-summary" aria-label="扫描统计">
          <span><strong>{scan?.stats.total ?? 0}</strong> 资产</span>
          <span><strong>{scan?.stats.migratable ?? 0}</strong> 可迁移</span>
          <span><strong>{scan?.stats.blocked ?? 0}</strong> 受限</span>
        </div>

        <div className="header-actions">
          <button type="button" className="primary icon-text" onClick={runScan} disabled={busy}>
            {busy ? <RefreshCw size={15} className="spin" /> : <ScanLine size={15} />}
            {busy ? (settings.locale === 'en-US' ? 'Scanning' : '扫描中') : (settings.locale === 'en-US' ? 'Scan' : '扫描资产')}
          </button>
          <button type="button" className="ghost icon-text target-button" onClick={pickTarget}>
            <Folder size={15} />
            <span>{settings.targetRoot || (settings.locale === 'en-US' ? 'Target' : '选择目标')}</span>
          </button>
        </div>

        <button
          type="button"
          className={clsx('ghost icon-only', settings.ai && 'is-bound')}
          title={settings.ai ? `AI: ${settings.ai.provider}` : '设置'}
          onClick={() => setShowSettings(true)}
        >
          {settings.ai ? <Sparkles size={16} /> : <Settings size={16} />}
        </button>
      </header>

      {err && <div className="banner error">{err}</div>}
      {!err && scanReminder && <div className="banner info">{scanReminder}</div>}

      <main className="workbench">
        <aside className="task-sidebar">
          <div className="menu-toggle-row">
            <span>菜单</span>
            <button
              type="button"
              className="icon-only subtle"
              title={menuCollapsed ? '展开左侧菜单' : '收起左侧菜单'}
              onClick={() => setMenuCollapsed((value) => !value)}
            >
              {menuCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </div>
          <nav className="task-switcher" aria-label="BlueTidy 功能">
            {focusItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={clsx(focusView === item.id && 'active')}
                  onClick={() => setFocusView(item.id)}
                  title={`${item.label} · ${item.desc}`}
                >
                  <Icon size={18} />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.desc}</small>
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="asset-browser">
            <div className="pane-head">
              <span>软件资产库</span>
              <span className="muted">{filteredAssets.length} / {scan?.assets.length ?? 0}</span>
            </div>
            <AssetTable
              assets={filteredAssets}
              selectedId={selected?.id ?? null}
              batchSelectedIds={batchIds}
              query={query}
              filter={filter}
              onQuery={setQuery}
              onFilter={setFilter}
              onSelect={(asset) => {
                setSelected(asset);
                if (focusView === 'transactions' || focusView === 'dashboard') setFocusView('assets');
              }}
              onToggleBatch={(asset) => {
                setBatchIds((current) => (
                  current.includes(asset.id)
                    ? current.filter((id) => id !== asset.id)
                    : [...current, asset.id]
                ));
              }}
              onBatchSelect={(assets) => {
                setBatchIds(Array.from(new Set([...batchIds, ...assets.map((asset) => asset.id)])));
                setFocusView('batch');
              }}
              onBatchClear={() => setBatchIds([])}
            />
          </div>
        </aside>

        <section className="stage-shell">
          <div className="stage-header">
            <div className="stage-crumb">
              <span>{currentView.kicker}</span>
              <ChevronRight size={13} />
              <span>{focusView === 'dashboard' ? '系统总览' : focusView === 'batch' ? `${batchAssets.length} 个已选` : focusView === 'transactions' ? '全部事务' : selected?.name ?? '未选择资产'}</span>
            </div>
            <div className="stage-title-row">
              <div>
                <h1>{currentView.title}</h1>
                <p>{currentView.description}</p>
              </div>
              <AssetQuickActions asset={focusView === 'transactions' || focusView === 'dashboard' || focusView === 'batch' ? null : selected} />
            </div>
            <div className="focus-facts">
              <span><strong>{scan ? formatBytes(totalBytes) : '-'}</strong> 已识别体积</span>
              <span><strong>{transactions.length}</strong> 事务</span>
              <span><strong>{settings.targetRoot ? '已设置' : '未设置'}</strong> 迁移目标</span>
              <span><strong>{batchIds.length}</strong> 批量选择</span>
              {scanDelta && (
                <span><strong>+{scanDelta.added}/-{scanDelta.removed}/{scanDelta.changed}</strong> 变化</span>
              )}
            </div>
          </div>

          <div className={clsx('stage-content', `stage-${focusView}`)}>
            {focusView === 'dashboard' && (
              <DashboardPanel
                scan={scan}
                selected={selected}
                transactions={transactions}
                targetRoot={settings.targetRoot}
                scanning={busy}
                onScan={runScan}
                onOpenAssets={() => setFocusView('assets')}
                onOpenCleanup={(asset) => {
                  if (asset) setSelected(asset);
                  setFocusView('cleanup');
                }}
                onOpenMigration={(asset) => {
                  if (asset) setSelected(asset);
                  setFocusView('migration');
                }}
                onOpenTransactions={() => setFocusView('transactions')}
              />
            )}
            {focusView === 'assets' && (
              <AdvisorPanel
                asset={selected}
                detail={detail}
                ai={settings.ai}
                variant="detail"
                onOpenCleanup={() => setFocusView('cleanup')}
                onOpenMigration={() => setFocusView('migration')}
              />
            )}
            {focusView === 'cleanup' && (
              <CleanupPanel asset={selected} />
            )}
            {focusView === 'migration' && (
              <GovernancePanel
                asset={selected}
                targetRoot={settings.targetRoot}
                transactions={transactions}
                onTransactionsChanged={refreshTransactions}
                variant="main"
              />
            )}
            {focusView === 'batch' && (
              <BatchPanel
                assets={batchAssets}
                targetRoot={settings.targetRoot}
                onTransactionsChanged={refreshTransactions}
              />
            )}
            {focusView === 'transactions' && (
              <GovernancePanel
                asset={null}
                targetRoot={settings.targetRoot}
                transactions={transactions}
                onTransactionsChanged={refreshTransactions}
                variant="transactions"
              />
            )}
          </div>
        </section>

        <aside className="assistant-dock">
          {aiOpen ? (
            <>
              <div className="assistant-head">
                <span><Bot size={15} /> TidyPilot</span>
                <div>
                  <span className="muted">{settings.ai ? settings.ai.provider : '本地规则'}</span>
                  <button
                    type="button"
                    className="icon-only subtle"
                    title="收起 AI 侧栏"
                    onClick={() => setAiOpen(false)}
                  >
                    <PanelRightClose size={15} />
                  </button>
                </div>
              </div>
              <AdvisorPanel asset={selected} detail={detail} ai={settings.ai} variant="chat" />
            </>
          ) : null}
          <button
            type="button"
            className={clsx('assistant-restore', !aiOpen && 'assistant-restore-full')}
            title="展开 AI 侧栏"
            onClick={() => setAiOpen(true)}
          >
            <PanelRightOpen size={16} />
            <Bot size={16} />
          </button>
        </aside>
      </main>

      <footer className="statusbar">
        <span>BlueTidy v0.1.0</span>
          <span>{scan ? `估算 ${formatBytes(scan.assets.reduce((sum, item) => sum + item.size_bytes, 0))}` : '未扫描'}</span>
      </footer>

      {showSettings && (
        <SettingsModal
          settings={settings}
          onSave={updateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}

function viewMeta(view: FocusView, locale: AppSettings['locale']) {
  if (locale === 'en-US') {
    if (view === 'dashboard') {
      return {
        kicker: 'DASHBOARD',
        title: 'Home',
        description: 'See space first, then act.',
      };
    }
    if (view === 'cleanup') {
      return {
        kicker: 'CLEANUP',
        title: 'Slim',
        description: 'Clean cache, logs, and temp folders.',
      };
    }
    if (view === 'migration') {
      return {
        kicker: 'MIGRATION',
        title: 'Move',
        description: 'Build a plan before moving software.',
      };
    }
    if (view === 'transactions') {
      return {
        kicker: 'ROLLBACK',
        title: 'Rollback',
        description: 'Review and restore migration transactions.',
      };
    }
    if (view === 'batch') {
      return {
        kicker: 'BATCH',
        title: 'Batch',
        description: 'Select assets, preflight, then run serially.',
      };
    }
    return {
      kicker: 'ASSET',
      title: 'Assets',
      description: 'Review sources, evidence, and risk.',
    };
  }
  if (view === 'dashboard') {
    return {
      kicker: 'DASHBOARD',
      title: '首页',
      description: '先看空间，再处理。',
    };
  }
  if (view === 'cleanup') {
    return {
      kicker: 'CLEANUP',
      title: '瘦身',
      description: '清缓存、日志、临时目录。',
    };
  }
  if (view === 'migration') {
    return {
      kicker: 'MIGRATION',
      title: '迁移',
      description: '先生成计划，再执行。',
    };
  }
  if (view === 'transactions') {
    return {
      kicker: 'ROLLBACK',
      title: '回滚',
      description: '查看并恢复事务。',
    };
  }
  if (view === 'batch') {
    return {
      kicker: 'BATCH',
      title: '批量',
      description: '多选资产，预检后串行执行。',
    };
  }
  return {
    kicker: 'ASSET',
    title: '资产',
    description: '查看来源和判断。',
  };
}

function buildScanDelta(previous: SoftwareAsset[], next: SoftwareAsset[]): ScanDelta {
  const before = new Map(previous.map((asset) => [asset.id, asset]));
  const after = new Map(next.map((asset) => [asset.id, asset]));
  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const [id, asset] of after) {
    const old = before.get(id);
    if (!old) {
      added += 1;
      continue;
    }
    if (
      old.size_bytes !== asset.size_bytes
      || old.install_location !== asset.install_location
      || old.migration.support !== asset.migration.support
    ) {
      changed += 1;
    }
  }
  for (const id of before.keys()) {
    if (!after.has(id)) removed += 1;
  }
  return { added, removed, changed };
}

function scanReminderText(hours: number): string | null {
  const raw = localStorage.getItem('bluetidy.lastScanAt');
  if (!raw) return null;
  const last = new Date(raw);
  if (Number.isNaN(last.getTime())) return null;
  const elapsedHours = (Date.now() - last.getTime()) / 3_600_000;
  if (elapsedHours < hours) return null;
  return `距离上次扫描已超过 ${hours} 小时，建议重新扫描资产。`;
}
