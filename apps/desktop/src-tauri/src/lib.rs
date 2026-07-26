use std::collections::HashMap;
use std::fs;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use bluetidy_asset_model::{
    AdvisorReply, AdvisorRequest, AiSettings, AssetDetail, AssetSource, CleanupPlan, CleanupResult,
    ConfidenceScore, InstallKind, MigrationCapability, MigrationPlan, MigrationSupport,
    MigrationTransaction, RiskLevel, RollbackResult, ScanResult, SoftwareAsset,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::RwLock;

static FOLDER_SCAN_CANCELLED: AtomicBool = AtomicBool::new(false);

struct AssetCache(RwLock<Vec<SoftwareAsset>>);

impl Default for AssetCache {
    fn default() -> Self {
        Self(RwLock::new(Vec::new()))
    }
}

struct PlanCache(RwLock<HashMap<String, MigrationPlan>>);

impl Default for PlanCache {
    fn default() -> Self {
        Self(RwLock::new(HashMap::new()))
    }
}

struct FolderScanCache(RwLock<HashMap<String, FolderUsageScan>>);

impl Default for FolderScanCache {
    fn default() -> Self {
        Self(RwLock::new(HashMap::new()))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FolderUsageItem {
    name: String,
    path: String,
    bytes: u64,
    logical_bytes: u64,
    allocated_bytes: u64,
    file_count: u64,
    directory_count: u64,
    unreadable_count: u64,
    kind: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FolderUsageScan {
    root: String,
    total_bytes: u64,
    logical_bytes: u64,
    allocated_bytes: u64,
    file_count: u64,
    directory_count: u64,
    unreadable_count: u64,
    items: Vec<FolderUsageItem>,
    cancelled: bool,
    complete: bool,
    duration_ms: u128,
    issues: Vec<FolderScanIssue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FolderScanIssue {
    path: String,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
struct FolderScanProgress {
    root: String,
    current_path: String,
    logical_bytes: u64,
    allocated_bytes: u64,
    file_count: u64,
    directory_count: u64,
    unreadable_count: u64,
    elapsed_ms: u128,
}

struct FolderScanContext {
    app: AppHandle,
    root: String,
    started: Instant,
    last_emit: Instant,
    logical_bytes: u64,
    allocated_bytes: u64,
    file_count: u64,
    directory_count: u64,
    unreadable_count: u64,
    issues: Vec<FolderScanIssue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct FolderScanSnapshot {
    id: String,
    created_at_ms: u64,
    scan: FolderUsageScan,
}

#[derive(Debug, Clone, Serialize)]
struct FolderScanSnapshotSummary {
    id: String,
    root: String,
    created_at_ms: u64,
    allocated_bytes: u64,
    file_count: u64,
    directory_count: u64,
    complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct AppSettings {
    target_root: String,
    ai: Option<AiSettings>,
    reminder_hours: Option<u32>,
    locale: Option<String>,
}

#[tauri::command]
async fn scan_assets(
    cache: State<'_, AssetCache>,
    plans: State<'_, PlanCache>,
) -> Result<ScanResult, String> {
    let result = tauri::async_runtime::spawn_blocking(bluetidy_collector::scan_assets)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    *cache.0.write().await = result.assets.clone();
    plans.0.write().await.clear();
    Ok(result)
}

#[tauri::command]
async fn get_asset_detail(
    asset_id: String,
    cache: State<'_, AssetCache>,
) -> Result<AssetDetail, String> {
    let assets = cache.0.read().await;
    let asset = assets
        .iter()
        .find(|asset| asset.id == asset_id)
        .cloned()
        .ok_or_else(|| format!("asset not found: {asset_id}"))?;
    Ok(bluetidy_collector::asset_detail(&asset))
}

#[tauri::command]
async fn build_migration_plan(
    asset_id: String,
    target_root: String,
    cache: State<'_, AssetCache>,
    plans: State<'_, PlanCache>,
) -> Result<MigrationPlan, String> {
    let asset = {
        let assets = cache.0.read().await;
        assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .cloned()
            .ok_or_else(|| format!("asset not found: {asset_id}"))?
    };
    let plan = tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::build_migration_plan(&asset, target_root)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    plans.0.write().await.insert(plan.id.clone(), plan.clone());
    Ok(plan)
}

#[tauri::command]
async fn register_folder_migration_source(
    source_path: String,
    cache: State<'_, AssetCache>,
) -> Result<SoftwareAsset, String> {
    let source = PathBuf::from(source_path.trim());
    validate_folder_migration_source(&source)?;
    let name = source
        .file_name()
        .and_then(|value| value.to_str())
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "所选文件夹名称无效。".to_string())?
        .to_string();
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    source
        .display()
        .to_string()
        .to_lowercase()
        .hash(&mut hasher);
    let asset = SoftwareAsset {
        id: format!("folder-{:016x}", hasher.finish()),
        name,
        publisher: Some("用户文件夹".to_string()),
        version: None,
        install_location: Some(source.display().to_string()),
        on_system_drive: source
            .to_string_lossy()
            .to_ascii_lowercase()
            .starts_with("c:\\"),
        uninstall_string: None,
        display_icon: None,
        size_bytes: 0,
        sources: vec![AssetSource::Heuristic],
        install_kind: InstallKind::Unknown,
        risk: RiskLevel::Medium,
        confidence: ConfidenceScore {
            value: 90,
            reasons: vec!["由用户手动选择的文件夹。".to_string()],
        },
        migration: MigrationCapability {
            support: MigrationSupport::Caution,
            reason: "文件夹迁移会在原路径创建目录联接；请先关闭正在使用该目录的程序。".to_string(),
            confidence: ConfidenceScore {
                value: 78,
                reasons: vec!["仅允许用户目录内的具体子文件夹。".to_string()],
            },
            estimated_bytes: 0,
            blockers: Vec::new(),
        },
        registry_key: None,
    };
    let mut assets = cache.0.write().await;
    assets.retain(|item| item.id != asset.id);
    assets.push(asset.clone());
    Ok(asset)
}

#[tauri::command]
async fn scan_folder_usage(
    source_path: String,
    force: bool,
    cache: State<'_, FolderScanCache>,
    app: AppHandle,
) -> Result<FolderUsageScan, String> {
    let source = PathBuf::from(source_path.trim());
    validate_folder_scan_root(&source)?;
    let source = source.canonicalize().map_err(|error| error.to_string())?;
    let key = folder_scan_key(&source);
    if !force {
        if let Some(scan) = cache.0.read().await.get(&key).cloned() {
            return Ok(scan);
        }
    }
    if force {
        cache.0.write().await.clear();
    }
    FOLDER_SCAN_CANCELLED.store(false, Ordering::Relaxed);
    let (scan, discovered) =
        tauri::async_runtime::spawn_blocking(move || folder_usage_scan(&source, app))
            .await
            .map_err(|error| error.to_string())??;
    if !scan.cancelled {
        cache.0.write().await.extend(discovered);
    }
    Ok(scan)
}

#[tauri::command]
async fn export_folder_scan(
    source_path: String,
    destination_path: String,
    cache: State<'_, FolderScanCache>,
) -> Result<(), String> {
    let source = PathBuf::from(source_path.trim())
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let scan = cache
        .0
        .read()
        .await
        .get(&folder_scan_key(&source))
        .cloned()
        .ok_or_else(|| "扫描缓存不存在，请重新扫描后导出。".to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut output = String::from("name,path,kind,allocated_bytes,logical_bytes,file_count,directory_count,unreadable_count\n");
        for item in scan.items {
            output.push_str(&format!(
                "{},{},{},{},{},{},{},{}\n",
                csv_cell(&item.name),
                csv_cell(&item.path),
                item.kind,
                item.allocated_bytes,
                item.logical_bytes,
                item.file_count,
                item.directory_count,
                item.unreadable_count
            ));
        }
        fs::write(destination_path, output).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_folder_scan_snapshots(
    source_path: String,
) -> Result<Vec<FolderScanSnapshotSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let normalized_root = folder_scan_key(Path::new(source_path.trim()));
        let dir = folder_snapshot_dir()?;
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut summaries = Vec::new();
        for entry in fs::read_dir(dir)
            .map_err(|error| error.to_string())?
            .flatten()
        {
            if entry.path().extension().and_then(|value| value.to_str()) != Some("json") {
                continue;
            }
            let Ok(text) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let Ok(snapshot) = serde_json::from_str::<FolderScanSnapshot>(&text) else {
                continue;
            };
            if folder_scan_key(Path::new(&snapshot.scan.root)) != normalized_root {
                continue;
            }
            summaries.push(FolderScanSnapshotSummary {
                id: snapshot.id,
                root: snapshot.scan.root,
                created_at_ms: snapshot.created_at_ms,
                allocated_bytes: snapshot.scan.allocated_bytes,
                file_count: snapshot.scan.file_count,
                directory_count: snapshot.scan.directory_count,
                complete: snapshot.scan.complete,
            });
        }
        summaries.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
        summaries.truncate(20);
        Ok(summaries)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn load_folder_scan_snapshot(snapshot_id: String) -> Result<FolderUsageScan, String> {
    if snapshot_id.is_empty()
        || !snapshot_id
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || value == '-')
    {
        return Err("快照标识无效。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let path = folder_snapshot_dir()?.join(format!("{snapshot_id}.json"));
        let text = fs::read_to_string(path).map_err(|error| error.to_string())?;
        serde_json::from_str::<FolderScanSnapshot>(&text)
            .map(|snapshot| snapshot.scan)
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
fn cancel_folder_scan() {
    FOLDER_SCAN_CANCELLED.store(true, Ordering::Relaxed);
}

#[tauri::command]
async fn execute_migration(
    plan_id: String,
    cache: State<'_, AssetCache>,
    plans: State<'_, PlanCache>,
) -> Result<MigrationTransaction, String> {
    let saved_plan = plans
        .0
        .read()
        .await
        .get(&plan_id)
        .cloned()
        .ok_or_else(|| "迁移计划不存在、已过期，或需要重新预检。".to_string())?;
    let asset = cache
        .0
        .read()
        .await
        .iter()
        .find(|asset| asset.id == saved_plan.asset_id)
        .cloned()
        .ok_or_else(|| "资产缓存已失效，请重新扫描后再生成计划。".to_string())?;
    let target_root = PathBuf::from(&saved_plan.target_path)
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "迁移计划目标路径无效。".to_string())?;
    let refreshed_plan = tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::build_migration_plan(&asset, target_root)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if refreshed_plan.source_path != saved_plan.source_path
        || refreshed_plan.target_path != saved_plan.target_path
    {
        return Err("迁移计划已变化，请重新确认。".to_string());
    }
    let transaction = tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::execute_migration(refreshed_plan)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    plans.0.write().await.remove(&plan_id);
    Ok(transaction)
}

#[tauri::command]
async fn rollback_transaction(transaction_id: String) -> Result<RollbackResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::rollback_transaction(&transaction_id)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_transactions() -> Result<Vec<MigrationTransaction>, String> {
    tauri::async_runtime::spawn_blocking(bluetidy_migrator::list_transactions)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn build_cleanup_plan(
    asset_id: String,
    cache: State<'_, AssetCache>,
) -> Result<CleanupPlan, String> {
    let asset = {
        let assets = cache.0.read().await;
        assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .cloned()
            .ok_or_else(|| format!("asset not found: {asset_id}"))?
    };
    tauri::async_runtime::spawn_blocking(move || bluetidy_migrator::build_cleanup_plan(&asset))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn execute_cleanup(
    asset_id: String,
    candidate_ids: Vec<String>,
    cache: State<'_, AssetCache>,
) -> Result<CleanupResult, String> {
    let asset = {
        let assets = cache.0.read().await;
        assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .cloned()
            .ok_or_else(|| format!("asset not found: {asset_id}"))?
    };
    tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::execute_cleanup(&asset, &candidate_ids)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn advisor_chat(request: AdvisorRequest) -> Result<AdvisorReply, String> {
    bluetidy_advisor::advisor_chat(request)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn load_settings() -> Result<AppSettings, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let path = settings_path()?;
        if !path.exists() {
            return Ok(AppSettings::default());
        }
        let text = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        serde_json::from_str(&text).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_settings(settings: AppSettings) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = settings_path()?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let text = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
        fs::write(&path, text).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_asset_location(asset_id: String, cache: State<'_, AssetCache>) -> Result<(), String> {
    let location = cache
        .0
        .read()
        .await
        .iter()
        .find(|asset| asset.id == asset_id)
        .and_then(|asset| asset.install_location.clone())
        .ok_or_else(|| "未找到可打开的安装目录，请重新扫描。".to_string())?;
    let path = PathBuf::from(location);
    if !path.is_dir() {
        return Err("安装目录不存在或不可访问。".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            std::process::Command::new("explorer.exe")
                .arg(path)
                .spawn()
                .map_err(|error| error.to_string())?;
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let _ = path;
            Err("仅支持在 Windows 中打开安装目录。".to_string())
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

fn settings_path() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("BLUETIDY_DATA_DIR") {
        return Ok(PathBuf::from(dir).join("settings.json"));
    }
    let dir = dirs::data_dir()
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .ok_or_else(|| "cannot locate APPDATA directory".to_string())?;
    Ok(dir.join("BlueTidy").join("settings.json"))
}

fn validate_folder_migration_source(source: &PathBuf) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source).map_err(|error| error.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("只能迁移真实存在的文件夹，不能选择文件或已有链接。".to_string());
    }
    let source = source.canonicalize().map_err(|error| error.to_string())?;
    let profile = dirs::home_dir()
        .ok_or_else(|| "无法定位当前用户目录。".to_string())?
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if source == profile || !source.starts_with(&profile) {
        return Err("文件夹迁移仅允许当前用户目录内的具体子文件夹。".to_string());
    }
    for variable in ["APPDATA", "LOCALAPPDATA", "USERPROFILE", "ONEDRIVE"] {
        if let Some(root) = std::env::var_os(variable) {
            let root = PathBuf::from(root);
            if let Ok(root) = root.canonicalize() {
                if source == root {
                    return Err(format!(
                        "不能迁移整个 {variable} 根目录；请选择其中的单个应用或数据文件夹。"
                    ));
                }
            }
        }
    }
    Ok(())
}

fn validate_folder_scan_root(source: &PathBuf) -> Result<(), String> {
    let metadata = fs::symlink_metadata(source).map_err(|error| error.to_string())?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err("只能扫描真实存在的文件夹，不能选择文件或已有链接。".to_string());
    }
    Ok(())
}

fn folder_usage_scan(
    root: &PathBuf,
    app: AppHandle,
) -> Result<(FolderUsageScan, HashMap<String, FolderUsageScan>), String> {
    let mut cache = HashMap::new();
    let started = Instant::now();
    let mut context = FolderScanContext {
        app,
        root: root.display().to_string(),
        started,
        last_emit: started
            .checked_sub(Duration::from_secs(1))
            .unwrap_or(started),
        logical_bytes: 0,
        allocated_bytes: 0,
        file_count: 0,
        directory_count: 0,
        unreadable_count: 0,
        issues: Vec::new(),
    };
    let mut scan = build_folder_usage_scan(root, &mut cache, &mut context, true)?;
    scan.duration_ms = started.elapsed().as_millis();
    scan.issues = std::mem::take(&mut context.issues);
    scan.unreadable_count = context.unreadable_count;
    scan.complete = !scan.cancelled && scan.unreadable_count == 0;
    emit_folder_scan_progress(&mut context, root, true);
    if !scan.cancelled {
        let _ = save_folder_scan_snapshot(&scan);
    }
    cache.insert(folder_scan_key(root), scan.clone());
    Ok((scan, cache))
}

fn build_folder_usage_scan(
    root: &PathBuf,
    cache: &mut HashMap<String, FolderUsageScan>,
    context: &mut FolderScanContext,
    is_root: bool,
) -> Result<FolderUsageScan, String> {
    let mut items = Vec::new();
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if is_root => {
            return Err(format!("无法读取扫描根目录 {}：{error}", root.display()))
        }
        Err(error) => {
            record_scan_issue(context, root, &error);
            return Ok(empty_folder_scan(root, true));
        }
    };
    for entry_result in entries {
        if FOLDER_SCAN_CANCELLED.load(Ordering::Relaxed) {
            break;
        }
        let entry = match entry_result {
            Ok(entry) => entry,
            Err(error) => {
                record_scan_issue(context, root, &error);
                continue;
            }
        };
        let path = entry.path();
        let metadata = match fs::symlink_metadata(&path) {
            Ok(metadata) => metadata,
            Err(error) => {
                record_scan_issue(context, &path, &error);
                continue;
            }
        };
        if metadata.file_type().is_symlink() {
            continue;
        }
        let (logical_bytes, allocated_bytes, file_count, directory_count, unreadable_count) =
            if metadata.is_dir() {
                context.directory_count = context.directory_count.saturating_add(1);
                let child = build_folder_usage_scan(&path, cache, context, false)?;
                (
                    child.logical_bytes,
                    child.allocated_bytes,
                    child.file_count,
                    child.directory_count.saturating_add(1),
                    child.unreadable_count,
                )
            } else {
                let logical = metadata.len();
                let allocated = allocated_file_size(&path, logical);
                context.file_count = context.file_count.saturating_add(1);
                context.logical_bytes = context.logical_bytes.saturating_add(logical);
                context.allocated_bytes = context.allocated_bytes.saturating_add(allocated);
                (logical, allocated, 1, 0, 0)
            };
        items.push(FolderUsageItem {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.display().to_string(),
            bytes: allocated_bytes,
            logical_bytes,
            allocated_bytes,
            file_count,
            directory_count,
            unreadable_count,
            kind: if metadata.is_dir() {
                "folder".to_string()
            } else {
                "file".to_string()
            },
        });
        emit_folder_scan_progress(context, &path, false);
    }
    items.sort_by_key(|item| std::cmp::Reverse(item.bytes));
    let logical_bytes = items.iter().map(|item| item.logical_bytes).sum();
    let allocated_bytes = items.iter().map(|item| item.allocated_bytes).sum();
    let file_count = items.iter().map(|item| item.file_count).sum();
    let directory_count = items.iter().map(|item| item.directory_count).sum();
    let unreadable_count = items.iter().map(|item| item.unreadable_count).sum();
    let cancelled = FOLDER_SCAN_CANCELLED.load(Ordering::Relaxed);
    let scan = FolderUsageScan {
        root: root.display().to_string(),
        total_bytes: allocated_bytes,
        logical_bytes,
        allocated_bytes,
        file_count,
        directory_count,
        unreadable_count,
        items,
        cancelled,
        complete: !cancelled && unreadable_count == 0,
        duration_ms: 0,
        issues: Vec::new(),
    };
    if !scan.cancelled {
        cache.insert(folder_scan_key(root), scan.clone());
    }
    Ok(scan)
}

fn empty_folder_scan(root: &Path, unreadable: bool) -> FolderUsageScan {
    FolderUsageScan {
        root: root.display().to_string(),
        total_bytes: 0,
        logical_bytes: 0,
        allocated_bytes: 0,
        file_count: 0,
        directory_count: 0,
        unreadable_count: u64::from(unreadable),
        items: Vec::new(),
        cancelled: FOLDER_SCAN_CANCELLED.load(Ordering::Relaxed),
        complete: false,
        duration_ms: 0,
        issues: Vec::new(),
    }
}

fn record_scan_issue(context: &mut FolderScanContext, path: &Path, error: &std::io::Error) {
    context.unreadable_count = context.unreadable_count.saturating_add(1);
    if context.issues.len() < 200 {
        context.issues.push(FolderScanIssue {
            path: path.display().to_string(),
            message: error.to_string(),
        });
    }
}

fn emit_folder_scan_progress(context: &mut FolderScanContext, current_path: &Path, force: bool) {
    if !force && context.last_emit.elapsed() < Duration::from_millis(150) {
        return;
    }
    context.last_emit = Instant::now();
    let _ = context.app.emit(
        "folder-scan-progress",
        FolderScanProgress {
            root: context.root.clone(),
            current_path: current_path.display().to_string(),
            logical_bytes: context.logical_bytes,
            allocated_bytes: context.allocated_bytes,
            file_count: context.file_count,
            directory_count: context.directory_count,
            unreadable_count: context.unreadable_count,
            elapsed_ms: context.started.elapsed().as_millis(),
        },
    );
}

#[cfg(windows)]
fn allocated_file_size(path: &Path, fallback: u64) -> u64 {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Foundation::{GetLastError, SetLastError};
    use windows_sys::Win32::Storage::FileSystem::GetCompressedFileSizeW;

    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut high = 0u32;
    unsafe { SetLastError(0) };
    let low = unsafe { GetCompressedFileSizeW(wide.as_ptr(), &mut high) };
    let error = unsafe { GetLastError() };
    if low == u32::MAX && error != 0 {
        fallback
    } else {
        ((high as u64) << 32) | low as u64
    }
}

#[cfg(not(windows))]
fn allocated_file_size(_path: &Path, fallback: u64) -> u64 {
    fallback
}

fn folder_scan_key(path: &std::path::Path) -> String {
    path.display().to_string().replace('/', "\\").to_lowercase()
}

fn csv_cell(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

fn folder_snapshot_dir() -> Result<PathBuf, String> {
    let base = if let Some(dir) = std::env::var_os("BLUETIDY_DATA_DIR") {
        PathBuf::from(dir)
    } else {
        dirs::data_dir()
            .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
            .ok_or_else(|| "无法定位应用数据目录。".to_string())?
            .join("BlueTidy")
    };
    Ok(base.join("folder-snapshots"))
}

fn save_folder_scan_snapshot(scan: &FolderUsageScan) -> Result<(), String> {
    use std::time::{SystemTime, UNIX_EPOCH};
    let created_at_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis() as u64;
    let id = format!("scan-{created_at_ms}");
    let snapshot = FolderScanSnapshot {
        id: id.clone(),
        created_at_ms,
        scan: scan.clone(),
    };
    let dir = folder_snapshot_dir()?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let text = serde_json::to_string(&snapshot).map_err(|error| error.to_string())?;
    fs::write(dir.join(format!("{id}.json")), text).map_err(|error| error.to_string())?;

    let mut files: Vec<_> = fs::read_dir(&dir)
        .map_err(|error| error.to_string())?
        .flatten()
        .filter(|entry| entry.path().extension().and_then(|value| value.to_str()) == Some("json"))
        .collect();
    files.sort_by_key(|entry| std::cmp::Reverse(entry.file_name()));
    for entry in files.into_iter().skip(50) {
        let _ = fs::remove_file(entry.path());
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AssetCache::default())
        .manage(PlanCache::default())
        .manage(FolderScanCache::default())
        .invoke_handler(tauri::generate_handler![
            scan_assets,
            get_asset_detail,
            build_migration_plan,
            register_folder_migration_source,
            scan_folder_usage,
            export_folder_scan,
            list_folder_scan_snapshots,
            load_folder_scan_snapshot,
            cancel_folder_scan,
            execute_migration,
            rollback_transaction,
            list_transactions,
            build_cleanup_plan,
            execute_cleanup,
            advisor_chat,
            load_settings,
            save_settings,
            open_asset_location,
        ])
        .setup(|app| {
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running BlueTidy");
}
