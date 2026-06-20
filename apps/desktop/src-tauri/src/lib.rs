use std::fs;
use std::path::PathBuf;

use bluetidy_asset_model::{
    AdvisorReply, AdvisorRequest, AiSettings, AssetDetail, CleanupPlan, CleanupResult,
    MigrationPlan, MigrationTransaction, RollbackResult, ScanResult, SoftwareAsset,
};
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use tokio::sync::RwLock;

struct AssetCache(RwLock<Vec<SoftwareAsset>>);

impl Default for AssetCache {
    fn default() -> Self {
        Self(RwLock::new(Vec::new()))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct AppSettings {
    target_root: String,
    ai: Option<AiSettings>,
    reminder_hours: Option<u32>,
    locale: Option<String>,
}

#[tauri::command]
async fn scan_assets(cache: State<'_, AssetCache>) -> Result<ScanResult, String> {
    let result = tauri::async_runtime::spawn_blocking(bluetidy_collector::scan_assets)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    *cache.0.write().await = result.assets.clone();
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
) -> Result<MigrationPlan, String> {
    let asset = {
        let assets = cache.0.read().await;
        assets
            .iter()
            .find(|asset| asset.id == asset_id)
            .cloned()
            .ok_or_else(|| format!("asset not found: {asset_id}"))?
    };
    tauri::async_runtime::spawn_blocking(move || {
        bluetidy_migrator::build_migration_plan(&asset, target_root)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn execute_migration(plan: MigrationPlan) -> Result<MigrationTransaction, String> {
    tauri::async_runtime::spawn_blocking(move || bluetidy_migrator::execute_migration(plan))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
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

fn settings_path() -> Result<PathBuf, String> {
    if let Some(dir) = std::env::var_os("BLUETIDY_DATA_DIR") {
        return Ok(PathBuf::from(dir).join("settings.json"));
    }
    let dir = dirs::data_dir()
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .ok_or_else(|| "cannot locate APPDATA directory".to_string())?;
    Ok(dir.join("BlueTidy").join("settings.json"))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AssetCache::default())
        .invoke_handler(tauri::generate_handler![
            scan_assets,
            get_asset_detail,
            build_migration_plan,
            execute_migration,
            rollback_transaction,
            list_transactions,
            build_cleanup_plan,
            execute_cleanup,
            advisor_chat,
            load_settings,
            save_settings,
        ])
        .setup(|app| {
            let _ = app.get_webview_window("main");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running BlueTidy");
}
