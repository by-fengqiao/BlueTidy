import { open } from '@tauri-apps/plugin-dialog';
import clsx from 'clsx';
import {
  Bot,
  ChevronRight,
  Folder,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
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
import { FolderMigrationPanel } from './components/FolderMigrationPanel';
import { Logo } from './components/Logo';
import { SettingsModal } from './components/SettingsModal';
import type { AssetDetail, ScanResult, SoftwareAsset, SupportFilter, MigrationTransaction } from './types';
import { workspaceItems, workspaceMeta, type WorkspaceId } from './workspace';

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
  const [focusView, setFocusView] = useState<WorkspaceId>('dashboard');
  const [workMode, setWorkMode] = useState<'apps' | 'folders'>('apps');
  const [menuCollapsed, setMenuCollapsed] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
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

  const batchAssets = useMemo(() => {
    const ids = new Set(batchIds);
    return (scan?.assets ?? []).filter((asset) => ids.has(asset.id));
  }, [batchIds, scan?.assets]);

  const currentView = workspaceMeta(focusView, settings.locale);
  const focusItems = workspaceItems(settings.locale).filter((item) => (
    workMode === 'folders'
      ? item.id === 'folders' || item.id === 'folder_move' || item.id === 'transactions'
      : item.id !== 'folders' && item.id !== 'folder_move'
  ));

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
    document.documentElement.lang = settings.locale;
  }, [settings.locale]);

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

  const updateSettings = async (next: AppSettings) => {
    await api.saveSettings(next);
    setSettings(next);
    saveSettings(next);
  };

  async function refreshTransactions() {
    try {
      setTransactions(await api.listTransactions());
    } catch {
      setTransactions([]);
    }
  }

  async function refreshAssetsAfterMutation() {
    const selectedId = selected?.id;
    try {
      const next = await api.scanAssets();
      setScan(next);
      setSelected(selectedId ? next.assets.find((asset) => asset.id === selectedId) ?? null : next.assets[0] ?? null);
      setBatchIds((current) => current.filter((id) => next.assets.some((asset) => asset.id === id)));
    } catch (error) {
      setErr(`操作已完成，但重新扫描失败：${String(error)}`);
    }
  }

  return (
    <div className={clsx('app-shell', menuCollapsed && 'menu-collapsed', workMode === 'folders' && 'mode-folders')}>
      <header className="app-header">
        <div className="brand-block">
          <Logo size={34} />
          <div>
            <strong>BlueTidy</strong>
            <span>{settings.locale === 'en-US' ? 'Software move and cleanup' : '软件搬家与清理'}</span>
          </div>
        </div>

        {workMode === 'apps' && <div className="scan-summary" aria-label="扫描统计">
          <span><strong>{scan?.stats.total ?? 0}</strong> 资产</span>
          <span><strong>{scan?.stats.migratable ?? 0}</strong> 可迁移</span>
          <span><strong>{scan?.stats.blocked ?? 0}</strong> 受限</span>
        </div>}

        <div className="header-actions">
          {workMode === 'apps' && <button type="button" className="primary icon-text" onClick={runScan} disabled={busy}>
            {busy ? <RefreshCw size={15} className="spin" /> : <ScanLine size={15} />}
            {busy ? (settings.locale === 'en-US' ? 'Scanning' : '扫描中') : (settings.locale === 'en-US' ? 'Scan' : '扫描资产')}
          </button>}
          <button type="button" className="ghost icon-text target-button" onClick={pickTarget}>
            <Folder size={15} />
            <span>{settings.targetRoot || (settings.locale === 'en-US' ? 'Target' : '选择目标')}</span>
          </button>
        </div>

          <button
            type="button"
            className={clsx('ghost icon-only', settings.ai && 'is-bound')}
            title={settings.ai ? `AI: ${settings.ai.provider}` : '设置'}
            aria-label="打开设置"
          onClick={() => setShowSettings(true)}
        >
          {settings.ai ? <Sparkles size={16} /> : <Settings size={16} />}
        </button>
      </header>

      {err && <div className="banner error" role="status" aria-live="polite">{err}</div>}
      {!err && scanReminder && <div className="banner info" role="status" aria-live="polite">{scanReminder}</div>}

      <main className="workbench">
        <aside className="task-sidebar">
          <div className="menu-toggle-row">
            <span>菜单</span>
            <button
              type="button"
              className="icon-only subtle"
              title={menuCollapsed ? '展开左侧菜单' : '收起左侧菜单'}
              aria-label={menuCollapsed ? '展开左侧菜单' : '收起左侧菜单'}
              onClick={() => setMenuCollapsed((value) => !value)}
            >
              {menuCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
            </button>
          </div>
          <div className="mode-switcher" aria-label="工作模式">
            <button
              type="button"
              className={clsx(workMode === 'apps' && 'active')}
              onClick={() => { setWorkMode('apps'); setFocusView('dashboard'); }}
            >
              应用模式
            </button>
            <button
              type="button"
              className={clsx(workMode === 'folders' && 'active')}
              onClick={() => { setWorkMode('folders'); setFocusView('folders'); }}
            >
              文件夹模式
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

          {workMode === 'apps' && <div className="asset-browser">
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
          </div>}
        </aside>

        <section className="stage-shell">
          {focusView !== 'dashboard' && (
          <div className="stage-header">
            <div className="stage-crumb">
              <span>{currentView.kicker}</span>
              <ChevronRight size={13} />
              <span>{focusView === 'batch' ? `${batchAssets.length} 个已选` : focusView === 'transactions' ? '全部事务' : selected?.name ?? '未选择资产'}</span>
            </div>
            <div className="stage-title-row">
              <div>
                <h1>{currentView.title}</h1>
                <p>{currentView.description}</p>
              </div>
              <AssetQuickActions
                asset={focusView === 'transactions' || focusView === 'batch' ? null : selected}
                onOpenAssetFolder={async (asset) => {
                  try {
                    await api.openAssetLocation(asset.id);
                  } catch (error) {
                    setErr(`无法打开安装目录：${String(error)}`);
                  }
                }}
                onCopyError={(error) => setErr(`无法复制安装路径：${String(error)}`)}
              />
            </div>
          </div>
          )}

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
                onAnalyzeDisk={() => { setWorkMode('folders'); setFocusView('folders'); }}
                onGovernAssets={() => { setWorkMode('apps'); setFocusView('assets'); }}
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
                onTransactionsChanged={async () => {
                  await refreshTransactions();
                  await refreshAssetsAfterMutation();
                }}
                variant="main"
              />
            )}
            {focusView === 'folders' && (
              <FolderMigrationPanel
                targetRoot={settings.targetRoot}
                ai={settings.ai}
                onTransactionsChanged={async () => {
                  await refreshTransactions();
                }}
              />
            )}
            {focusView === 'folder_move' && (
              <FolderMigrationPanel
                targetRoot={settings.targetRoot}
                ai={settings.ai}
                variant="move"
                onTransactionsChanged={async () => {
                  await refreshTransactions();
                }}
              />
            )}
            {focusView === 'batch' && (
              <BatchPanel
                assets={batchAssets}
                targetRoot={settings.targetRoot}
                onTransactionsChanged={async () => {
                  await refreshTransactions();
                  await refreshAssetsAfterMutation();
                }}
              />
            )}
            {focusView === 'transactions' && (
              <GovernancePanel
                asset={null}
                targetRoot={settings.targetRoot}
                transactions={transactions}
                onTransactionsChanged={async () => {
                  await refreshTransactions();
                  await refreshAssetsAfterMutation();
                }}
                variant="transactions"
                transactionScope={workMode === 'folders' ? 'folders' : 'apps'}
              />
            )}
          </div>
        </section>

        {workMode === 'apps' && <aside className="governance-dock" aria-label="软件治理操作">
          <div className="governance-dock-head">
            <div>
              <span>治理操作</span>
              <strong>{selected?.name ?? '未选择软件'}</strong>
            </div>
            <span className={`support-dot support-${selected?.migration.support ?? 'unknown'}`} />
          </div>
          <div className="governance-dock-actions">
            <button type="button" className="primary" onClick={() => setFocusView('migration')} disabled={!selected}>预检并迁移</button>
            <button type="button" className="ghost" onClick={() => setFocusView('cleanup')} disabled={!selected}>分析可清理内容</button>
            <button type="button" className="ghost" onClick={() => setFocusView('transactions')}>查看并回滚事务</button>
          </div>
          <GovernancePanel
            asset={selected}
            targetRoot={settings.targetRoot}
            transactions={transactions}
            onTransactionsChanged={async () => {
              await refreshTransactions();
              await refreshAssetsAfterMutation();
            }}
            variant="rail"
            transactionScope="apps"
          />
          <details className="governance-ai-drawer">
            <summary><Bot size={14} aria-hidden="true" /> TidyPilot 风险解释</summary>
            <AdvisorPanel asset={selected} detail={detail} ai={settings.ai} variant="chat" />
          </details>
        </aside>}
      </main>

      <footer className="statusbar">
        <span>BlueTidy v0.2.0</span>
          <span>{workMode === 'folders' ? '文件夹治理模式' : scan ? `估算 ${formatBytes(scan.assets.reduce((sum, item) => sum + item.size_bytes, 0))}` : '未扫描'}</span>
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

function viewMeta(view: WorkspaceId, locale: AppSettings['locale']) {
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
    if (view === 'folders') {
      return {
        kicker: 'FOLDER MIGRATION',
        title: 'Folders',
        description: 'Move selected data folders with a reversible link.',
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
  if (view === 'folders') {
    return {
      kicker: 'FOLDER MIGRATION',
      title: '文件夹迁移',
      description: '迁移数据文件夹，并保留可回滚的原路径链接。',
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

function scanReminderText(hours: number): string | null {
  const raw = localStorage.getItem('bluetidy.lastScanAt');
  if (!raw) return null;
  const last = new Date(raw);
  if (Number.isNaN(last.getTime())) return null;
  const elapsedHours = (Date.now() - last.getTime()) / 3_600_000;
  if (elapsedHours < hours) return null;
  return `距离上次扫描已超过 ${hours} 小时，建议重新扫描资产。`;
}
