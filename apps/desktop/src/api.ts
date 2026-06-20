import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './env';
import { normalizeSettings, type AppSettings } from './settings';
import {
  mockAdvisor,
  mockCleanupPlan,
  mockCleanupResult,
  mockDetail,
  mockPlan,
  mockScanResult,
  mockTransaction,
} from './mock';
import type {
  AdvisorReply,
  AdvisorRequest,
  AssetDetail,
  CleanupPlan,
  CleanupResult,
  MigrationPlan,
  MigrationTransaction,
  RollbackResult,
  ScanResult,
} from './types';

let mockTransactions: MigrationTransaction[] = [];

export const api = {
  async scanAssets(): Promise<ScanResult> {
    if (!isTauri) return delayed(mockScanResult, 360);
    return invoke('scan_assets');
  },
  async getAssetDetail(assetId: string): Promise<AssetDetail> {
    if (!isTauri) return delayed(mockDetail(assetId), 120);
    return invoke('get_asset_detail', { assetId });
  },
  async buildMigrationPlan(assetId: string, targetRoot: string): Promise<MigrationPlan> {
    if (!isTauri) return delayed(mockPlan(assetId, targetRoot), 160);
    return invoke('build_migration_plan', { assetId, targetRoot });
  },
  async executeMigration(plan: MigrationPlan): Promise<MigrationTransaction> {
    if (!isTauri) {
      const tx = mockTransaction(plan);
      mockTransactions = [tx, ...mockTransactions];
      return delayed(tx, 520);
    }
    return invoke('execute_migration', { plan });
  },
  async rollbackTransaction(transactionId: string): Promise<RollbackResult> {
    if (!isTauri) {
      const tx = mockTransactions.find((item) => item.id === transactionId);
      if (!tx) throw new Error('transaction not found');
      tx.status = 'rolled_back';
      tx.updated_at = new Date().toISOString();
      return delayed({ transaction: tx, restored: true, message: '预览事务已回滚。' }, 300);
    }
    return invoke('rollback_transaction', { transactionId });
  },
  async listTransactions(): Promise<MigrationTransaction[]> {
    if (!isTauri) return delayed(mockTransactions, 100);
    return invoke('list_transactions');
  },
  async buildCleanupPlan(assetId: string): Promise<CleanupPlan> {
    if (!isTauri) return delayed(mockCleanupPlan(assetId), 180);
    return invoke('build_cleanup_plan', { assetId });
  },
  async executeCleanup(assetId: string, candidateIds: string[]): Promise<CleanupResult> {
    if (!isTauri) return delayed(mockCleanupResult(assetId, candidateIds), 420);
    return invoke('execute_cleanup', { assetId, candidateIds });
  },
  async advisorChat(request: AdvisorRequest): Promise<AdvisorReply> {
    if (!isTauri) return delayed(mockAdvisor(request.asset, request.prompt_id, request.question), 260);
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
      locale: value.locale === 'en-US' ? 'en-US' : 'zh-CN',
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

function delayed<T>(value: T, ms: number): Promise<T> {
  return new Promise((resolve) => window.setTimeout(() => resolve(value), ms));
}
