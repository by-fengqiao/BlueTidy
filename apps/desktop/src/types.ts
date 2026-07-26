export type AssetSource =
  | 'registry_uninstall'
  | 'start_menu_shortcut'
  | 'winget'
  | 'scoop'
  | 'steam'
  | 'epic'
  | 'xbox'
  | 'microsoft_store'
  | 'heuristic';

export type InstallKind = 'msi' | 'exe' | 'msix' | 'scoop' | 'winget' | 'unknown';
export type RiskLevel = 'low' | 'medium' | 'high' | 'blocked';
export type MigrationSupport = 'safe' | 'caution' | 'blocked' | 'unknown';
export type TransactionStatus = 'pending' | 'committed' | 'rolled_back' | 'failed';

export interface ConfidenceScore {
  value: number;
  reasons: string[];
}

export interface MigrationCapability {
  support: MigrationSupport;
  reason: string;
  confidence: ConfidenceScore;
  estimated_bytes: number;
  blockers: string[];
}

export interface SoftwareAsset {
  id: string;
  name: string;
  publisher?: string | null;
  version?: string | null;
  install_location?: string | null;
  on_system_drive: boolean;
  uninstall_string?: string | null;
  display_icon?: string | null;
  size_bytes: number;
  sources: AssetSource[];
  install_kind: InstallKind;
  risk: RiskLevel;
  confidence: ConfidenceScore;
  migration: MigrationCapability;
  registry_key?: string | null;
}

export interface AssetDetail {
  asset: SoftwareAsset;
  cache_dirs: string[];
  startup_entries: string[];
  registry_evidence: string[];
  notes: string[];
}

export interface ScanStats {
  total: number;
  migratable: number;
  cautious: number;
  blocked: number;
  duration_ms: number;
}

export interface ScanResult {
  scanned_at: string;
  assets: SoftwareAsset[];
  stats: ScanStats;
}

export interface MigrationPlan {
  id: string;
  asset_id: string;
  asset_name: string;
  source_path: string;
  target_path: string;
  support: MigrationSupport;
  risk: RiskLevel;
  estimated_bytes: number;
  warnings: string[];
  blockers: string[];
  requires_admin: boolean;
  created_at: string;
}

export interface MigrationTransaction {
  id: string;
  plan_id: string;
  asset_id: string;
  asset_name: string;
  source_path: string;
  target_path: string;
  junction_path: string;
  status: TransactionStatus;
  created_at: string;
  updated_at: string;
  log: string[];
}

export interface RollbackResult {
  transaction: MigrationTransaction;
  restored: boolean;
  message: string;
}

export interface FolderUsageItem {
  name: string;
  path: string;
  bytes: number;
  logical_bytes: number;
  allocated_bytes: number;
  file_count: number;
  directory_count: number;
  unreadable_count: number;
  kind: 'folder' | 'file';
}

export interface FolderScanIssue {
  path: string;
  message: string;
}

export interface FolderScanProgress {
  root: string;
  current_path: string;
  logical_bytes: number;
  allocated_bytes: number;
  file_count: number;
  directory_count: number;
  unreadable_count: number;
  elapsed_ms: number;
}

export interface FolderUsageScan {
  root: string;
  total_bytes: number;
  logical_bytes: number;
  allocated_bytes: number;
  file_count: number;
  directory_count: number;
  unreadable_count: number;
  items: FolderUsageItem[];
  cancelled: boolean;
  complete: boolean;
  duration_ms: number;
  issues: FolderScanIssue[];
}

export interface FolderScanSnapshotSummary {
  id: string;
  root: string;
  created_at_ms: number;
  allocated_bytes: number;
  file_count: number;
  directory_count: number;
  complete: boolean;
}

export type CleanupKind = 'cache' | 'log' | 'temp' | 'document' | 'example' | 'offline_help' | 'language_pack';
export type CleanupAction = 'delete_contents' | 'move_to_recycle_bin' | 'analyze_only';

export interface CleanupCandidate {
  id: string;
  asset_id: string;
  asset_name: string;
  kind: CleanupKind;
  label: string;
  path: string;
  estimated_bytes: number;
  confidence: ConfidenceScore;
  warnings: string[];
  action: CleanupAction;
  default_selected: boolean;
  requires_manual_confirmation: boolean;
}

export interface CleanupPlan {
  asset_id: string;
  asset_name: string;
  candidates: CleanupCandidate[];
  total_bytes: number;
  blockers: string[];
  created_at: string;
}

export interface CleanupItemResult {
  candidate: CleanupCandidate;
  removed: boolean;
  message: string;
}

export interface CleanupResult {
  asset_id: string;
  asset_name: string;
  removed_bytes: number;
  items: CleanupItemResult[];
  completed_at: string;
  recovery_note?: string | null;
}

export interface AiSettings {
  provider: string;
  endpoint: string;
  model: string;
  api_key: string;
}

export type AdvisorPromptId =
  | 'quick_assess'
  | 'c_drive_migration'
  | 'cleanup_slimming'
  | 'risk_review'
  | 'rollback_explain';

export interface AdvisorRequest {
  asset: SoftwareAsset;
  detail?: AssetDetail | null;
  question: string;
  prompt_id?: AdvisorPromptId | null;
  ai?: AiSettings | null;
}

export interface AdvisorReply {
  mode: string;
  title: string;
  summary: string;
  bullets: string[];
  risk: RiskLevel;
  suggested_action: string;
}

export type SupportFilter = 'all' | MigrationSupport;
