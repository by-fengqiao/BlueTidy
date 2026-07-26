import {
  Boxes,
  BrushCleaning,
  FolderOpen,
  History,
  LayoutDashboard,
  ListChecks,
  Route,
  type LucideIcon,
} from 'lucide-react';
import type { AppSettings } from './settings';

export type WorkspaceId = 'dashboard' | 'assets' | 'cleanup' | 'migration' | 'folders' | 'folder_move' | 'batch' | 'transactions';

export interface WorkspaceItem {
  id: WorkspaceId;
  label: string;
  desc: string;
  icon: LucideIcon;
}

const zh: WorkspaceItem[] = [
  { id: 'dashboard', label: '首页', desc: '概览', icon: LayoutDashboard },
  { id: 'assets', label: '资产库', desc: '发现', icon: Boxes },
  { id: 'cleanup', label: '瘦身', desc: '清理', icon: BrushCleaning },
  { id: 'migration', label: '应用迁移', desc: '软件', icon: Route },
  { id: 'folders', label: '文件夹迁移', desc: '数据', icon: FolderOpen },
  { id: 'folder_move', label: '直接迁移', desc: '文件夹', icon: Route },
  { id: 'batch', label: '批量队列', desc: '执行', icon: ListChecks },
  { id: 'transactions', label: '事务中心', desc: '回滚', icon: History },
];

const en: WorkspaceItem[] = [
  { id: 'dashboard', label: 'Home', desc: 'Overview', icon: LayoutDashboard },
  { id: 'assets', label: 'Assets', desc: 'Discover', icon: Boxes },
  { id: 'cleanup', label: 'Slim', desc: 'Clean', icon: BrushCleaning },
  { id: 'migration', label: 'Apps', desc: 'Move', icon: Route },
  { id: 'folders', label: 'Folders', desc: 'Data', icon: FolderOpen },
  { id: 'folder_move', label: 'Direct Move', desc: 'Folder', icon: Route },
  { id: 'batch', label: 'Batch', desc: 'Run', icon: ListChecks },
  { id: 'transactions', label: 'History', desc: 'Rollback', icon: History },
];

export function workspaceItems(locale: AppSettings['locale']): WorkspaceItem[] {
  return locale === 'en-US' ? en : zh;
}

export function workspaceMeta(view: WorkspaceId, locale: AppSettings['locale']) {
  const item = workspaceItems(locale).find((candidate) => candidate.id === view) ?? workspaceItems(locale)[0];
  return { kicker: item.desc.toUpperCase(), title: item.label, description: workspaceDescription(view, locale) };
}

function workspaceDescription(view: WorkspaceId, locale: AppSettings['locale']) {
  const chinese: Record<WorkspaceId, string> = {
    dashboard: '先看空间，再处理最值得做的事。',
    assets: '按空间收益与风险查看软件资产。',
    cleanup: '分析缓存、日志和临时目录。',
    migration: '迁移已扫描的软件安装目录。',
    folders: '迁移你选择的数据文件夹，并保留原路径链接。',
    folder_move: '直接选择一个已知文件夹，预检后迁移。',
    batch: '多选资产，预检后串行执行。',
    transactions: '查看并回滚已提交的迁移事务。',
  };
  const english: Record<WorkspaceId, string> = {
    dashboard: 'See space first, then act.', assets: 'Review assets by impact and risk.', cleanup: 'Analyze caches, logs, and temporary data.', migration: 'Move scanned application folders.', folders: 'Move selected folders with a reversible link.', batch: 'Preflight selected assets before serial execution.', transactions: 'Review and roll back committed transactions.',
    folder_move: 'Select a known folder, preflight it, and move it directly.',
  };
  return (locale === 'en-US' ? english : chinese)[view];
}
