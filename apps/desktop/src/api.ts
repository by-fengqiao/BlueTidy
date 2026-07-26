import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './env';
import { normalizeSettings, type AppSettings } from './settings';
import type {
  AdvisorReply,
  AdvisorRequest,
  AssetDetail,
  CleanupPlan,
  CleanupResult,
  FolderUsageScan,
  FolderScanSnapshotSummary,
  MigrationPlan,
  MigrationTransaction,
  RollbackResult,
  ScanResult,
  SoftwareAsset,
} from './types';

export const api = {
  async scanAssets(): Promise<ScanResult> {
    requireNativeRuntime();
    return invoke('scan_assets');
  },
  async getAssetDetail(assetId: string): Promise<AssetDetail> {
    requireNativeRuntime();
    return invoke('get_asset_detail', { assetId });
  },
  async buildMigrationPlan(assetId: string, targetRoot: string): Promise<MigrationPlan> {
    requireNativeRuntime();
    return invoke('build_migration_plan', { assetId, targetRoot });
  },
  async registerFolderMigrationSource(sourcePath: string): Promise<SoftwareAsset> {
    requireNativeRuntime();
    return invoke('register_folder_migration_source', { sourcePath });
  },
  async scanFolderUsage(sourcePath: string, force = false): Promise<FolderUsageScan> {
    requireNativeRuntime();
    return invoke('scan_folder_usage', { sourcePath, force });
  },
  async cancelFolderScan(): Promise<void> {
    requireNativeRuntime();
    return invoke('cancel_folder_scan');
  },
  async exportFolderScan(sourcePath: string, destinationPath: string): Promise<void> {
    requireNativeRuntime();
    return invoke('export_folder_scan', { sourcePath, destinationPath });
  },
  async listFolderScanSnapshots(sourcePath: string): Promise<FolderScanSnapshotSummary[]> {
    requireNativeRuntime();
    return invoke('list_folder_scan_snapshots', { sourcePath });
  },
  async loadFolderScanSnapshot(snapshotId: string): Promise<FolderUsageScan> {
    requireNativeRuntime();
    return invoke('load_folder_scan_snapshot', { snapshotId });
  },
  async executeMigration(plan: MigrationPlan): Promise<MigrationTransaction> {
    requireNativeRuntime();
    return invoke('execute_migration', { planId: plan.id });
  },
  async openAssetLocation(assetId: string): Promise<void> {
    requireNativeRuntime();
    return invoke('open_asset_location', { assetId });
  },
  async rollbackTransaction(transactionId: string): Promise<RollbackResult> {
    requireNativeRuntime();
    return invoke('rollback_transaction', { transactionId });
  },
  async listTransactions(): Promise<MigrationTransaction[]> {
    requireNativeRuntime();
    return invoke('list_transactions');
  },
  async buildCleanupPlan(assetId: string): Promise<CleanupPlan> {
    requireNativeRuntime();
    return invoke('build_cleanup_plan', { assetId });
  },
  async executeCleanup(assetId: string, candidateIds: string[]): Promise<CleanupResult> {
    requireNativeRuntime();
    return invoke('execute_cleanup', { assetId, candidateIds });
  },
  async advisorChat(request: AdvisorRequest): Promise<AdvisorReply> {
    requireNativeRuntime();
    return invoke('advisor_chat', { request });
  },
  async loadSettings(): Promise<AppSettings> {
    if (!isTauri) {
      const raw = localStorage.getItem('bluetidy.settings');
      return raw ? normalizeSettings(JSON.parse(raw)) : normalizeSettings({});
    }
    const value = await invoke<{
      target_root: string;
      ai: AppSettings['ai'];
      reminder_hours?: number | null;
      locale?: string | null;
    }>('load_settings');
    return normalizeSettings({
      targetRoot: value.target_root ?? '',
      ai: value.ai ?? null,
      reminderHours: value.reminder_hours ?? undefined,
      locale: 'zh-CN',
    });
  },
  async saveSettings(settings: AppSettings): Promise<void> {
    if (!isTauri) {
      localStorage.setItem('bluetidy.settings', JSON.stringify(settings));
      return;
    }
    await invoke('save_settings', {
      settings: {
        target_root: settings.targetRoot,
        ai: settings.ai,
        reminder_hours: settings.reminderHours,
        locale: settings.locale,
      },
    });
  },
};

function requireNativeRuntime(): void {
  if (!isTauri) {
    throw new Error('需要在 BlueTidy Windows 桌面应用中运行，浏览器预览不提供模拟业务数据。');
  }
}
