use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum AssetSource {
    RegistryUninstall,
    StartMenuShortcut,
    Winget,
    Scoop,
    Steam,
    Epic,
    Xbox,
    MicrosoftStore,
    Heuristic,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InstallKind {
    Msi,
    Exe,
    Msix,
    Scoop,
    Winget,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    Low,
    Medium,
    High,
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MigrationSupport {
    Safe,
    Caution,
    Blocked,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConfidenceScore {
    pub value: u8,
    pub reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MigrationCapability {
    pub support: MigrationSupport,
    pub reason: String,
    pub confidence: ConfidenceScore,
    pub estimated_bytes: u64,
    pub blockers: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SoftwareAsset {
    pub id: String,
    pub name: String,
    pub publisher: Option<String>,
    pub version: Option<String>,
    pub install_location: Option<String>,
    #[serde(default)]
    pub on_system_drive: bool,
    pub uninstall_string: Option<String>,
    pub display_icon: Option<String>,
    pub size_bytes: u64,
    pub sources: Vec<AssetSource>,
    pub install_kind: InstallKind,
    pub risk: RiskLevel,
    pub confidence: ConfidenceScore,
    pub migration: MigrationCapability,
    pub registry_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AssetDetail {
    pub asset: SoftwareAsset,
    pub cache_dirs: Vec<String>,
    pub startup_entries: Vec<String>,
    pub registry_evidence: Vec<String>,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScanStats {
    pub total: usize,
    pub migratable: usize,
    pub cautious: usize,
    pub blocked: usize,
    pub duration_ms: u128,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScanResult {
    pub scanned_at: DateTime<Utc>,
    pub assets: Vec<SoftwareAsset>,
    pub stats: ScanStats,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MigrationPlan {
    pub id: String,
    pub asset_id: String,
    pub asset_name: String,
    pub source_path: String,
    pub target_path: String,
    pub support: MigrationSupport,
    pub risk: RiskLevel,
    pub estimated_bytes: u64,
    pub warnings: Vec<String>,
    pub blockers: Vec<String>,
    pub requires_admin: bool,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TransactionStatus {
    Pending,
    Committed,
    RolledBack,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MigrationTransaction {
    pub id: String,
    pub plan_id: String,
    pub asset_id: String,
    pub asset_name: String,
    pub source_path: String,
    pub target_path: String,
    pub junction_path: String,
    pub status: TransactionStatus,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub log: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RollbackResult {
    pub transaction: MigrationTransaction,
    pub restored: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanupKind {
    Cache,
    Log,
    Temp,
    Document,
    Example,
    OfflineHelp,
    LanguagePack,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanupAction {
    DeleteContents,
    MoveToRecycleBin,
    AnalyzeOnly,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CleanupCandidate {
    pub id: String,
    pub asset_id: String,
    pub asset_name: String,
    pub kind: CleanupKind,
    pub label: String,
    pub path: String,
    pub estimated_bytes: u64,
    pub confidence: ConfidenceScore,
    pub warnings: Vec<String>,
    pub action: CleanupAction,
    pub default_selected: bool,
    pub requires_manual_confirmation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CleanupPlan {
    pub asset_id: String,
    pub asset_name: String,
    pub candidates: Vec<CleanupCandidate>,
    pub total_bytes: u64,
    pub blockers: Vec<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CleanupItemResult {
    pub candidate: CleanupCandidate,
    pub removed: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CleanupResult {
    pub asset_id: String,
    pub asset_name: String,
    pub removed_bytes: u64,
    pub items: Vec<CleanupItemResult>,
    pub completed_at: DateTime<Utc>,
    pub recovery_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CleanupTransactionStatus {
    Committed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CleanupTransaction {
    pub id: String,
    pub asset_id: String,
    pub asset_name: String,
    pub candidate: CleanupCandidate,
    pub status: CleanupTransactionStatus,
    pub recovery_hint: String,
    pub created_at: DateTime<Utc>,
    pub log: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AiSettings {
    pub provider: String,
    pub endpoint: String,
    pub model: String,
    pub api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AdvisorPromptId {
    QuickAssess,
    CDriveMigration,
    CleanupSlimming,
    RiskReview,
    RollbackExplain,
}

impl AdvisorPromptId {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::QuickAssess => "quick_assess",
            Self::CDriveMigration => "c_drive_migration",
            Self::CleanupSlimming => "cleanup_slimming",
            Self::RiskReview => "risk_review",
            Self::RollbackExplain => "rollback_explain",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AdvisorRequest {
    pub asset: SoftwareAsset,
    pub detail: Option<AssetDetail>,
    pub question: String,
    pub prompt_id: Option<AdvisorPromptId>,
    pub ai: Option<AiSettings>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AdvisorReply {
    pub mode: String,
    pub title: String,
    pub summary: String,
    pub bullets: Vec<String>,
    pub risk: RiskLevel,
    pub suggested_action: String,
}
