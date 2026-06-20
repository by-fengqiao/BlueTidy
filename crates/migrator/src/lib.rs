use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, MutexGuard, OnceLock, RwLock, RwLockReadGuard, RwLockWriteGuard};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use bluetidy_asset_model::{
    CleanupCandidate, CleanupItemResult, CleanupKind, CleanupPlan, CleanupResult, ConfidenceScore,
    MigrationPlan, MigrationSupport, MigrationTransaction, RollbackResult, SoftwareAsset,
    TransactionStatus,
};
use chrono::Utc;
use uuid::Uuid;
use walkdir::WalkDir;

const DEFAULT_TRANSACTION_LOG_ROTATE_BYTES: u64 = 4 * 1024 * 1024;
const TRANSACTION_LOG_MAX_ARCHIVES: usize = 5;
const FILE_WRITE_LOCK_STALE_SECS: u64 = 6 * 60 * 60;

static FILE_WRITE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static TRANSACTION_LOG_LOCK: OnceLock<RwLock<()>> = OnceLock::new();

pub fn build_migration_plan(
    asset: &SoftwareAsset,
    target_root: impl AsRef<Path>,
) -> Result<MigrationPlan> {
    let mut warnings = Vec::new();
    let mut blockers = Vec::new();

    let source_path = asset
        .install_location
        .as_deref()
        .ok_or_else(|| anyhow!("asset has no install_location"))?;
    let source = PathBuf::from(source_path);
    let target_root = target_root.as_ref();

    if !source.exists() {
        blockers.push("源安装目录不存在".to_string());
    }
    if !source.is_dir() {
        blockers.push("源路径不是目录".to_string());
    }
    if is_protected_path(&source) {
        blockers.push("源路径命中系统或安全边界".to_string());
    }
    if target_root.as_os_str().is_empty() {
        blockers.push("目标目录为空".to_string());
    }
    if !target_root.exists() {
        blockers.push("目标根目录不存在".to_string());
    }
    if is_same_or_child(target_root, &source) {
        blockers.push("目标不能在源目录内".to_string());
    }
    if asset.migration.support == MigrationSupport::Blocked {
        blockers.extend(asset.migration.blockers.clone());
    }

    let target_path = target_root.join(safe_dir_name(&asset.name));
    if target_path.exists() {
        blockers.push("目标目录已存在".to_string());
    }

    let estimated_bytes = dir_size(&source).unwrap_or(asset.size_bytes);

    if let Ok(available) = available_space(target_root) {
        if estimated_bytes > 0 && available < estimated_bytes {
            blockers.push(format!(
                "目标卷剩余空间不足：需要 {}，可用 {}",
                human_bytes(estimated_bytes),
                human_bytes(available)
            ));
        }
    } else {
        warnings.push("无法读取剩余空间，请手动确认。".to_string());
    }

    if let Some(process) = running_process_for_asset(asset) {
        warnings.push(format!("疑似运行中：{process}，建议先关闭。"));
    }

    if same_volume(&source, target_root) {
        warnings.push("同盘迁移，将快速重命名。".to_string());
    } else {
        warnings.push("跨盘迁移，将复制后删除源目录。".to_string());
    }
    if source
        .display()
        .to_string()
        .to_lowercase()
        .contains("\\program files")
    {
        warnings.push("Program Files 目录可能需管理员权限。".to_string());
    }

    Ok(MigrationPlan {
        id: Uuid::new_v4().to_string(),
        asset_id: asset.id.clone(),
        asset_name: asset.name.clone(),
        source_path: source.display().to_string(),
        target_path: target_path.display().to_string(),
        support: asset.migration.support.clone(),
        risk: asset.risk.clone(),
        estimated_bytes,
        warnings,
        blockers,
        requires_admin: requires_admin(&source),
        created_at: Utc::now(),
    })
}

pub fn execute_migration(plan: MigrationPlan) -> Result<MigrationTransaction> {
    let _file_write = acquire_file_write_lock("migration")?;
    if !plan.blockers.is_empty() {
        bail!("migration plan has blockers: {}", plan.blockers.join("；"));
    }
    let source = PathBuf::from(&plan.source_path);
    let target = PathBuf::from(&plan.target_path);
    if !source.exists() || !source.is_dir() {
        bail!("source directory is missing: {}", plan.source_path);
    }
    if target.exists() {
        bail!("target directory already exists: {}", plan.target_path);
    }

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .with_context(|| format!("create target parent {}", parent.display()))?;
    }

    let now = Utc::now();
    let mut tx = MigrationTransaction {
        id: Uuid::new_v4().to_string(),
        plan_id: plan.id,
        asset_id: plan.asset_id,
        asset_name: plan.asset_name,
        source_path: plan.source_path.clone(),
        target_path: plan.target_path.clone(),
        junction_path: plan.source_path.clone(),
        status: TransactionStatus::Pending,
        created_at: now,
        updated_at: now,
        log: vec!["pending: transaction created".to_string()],
    };
    append_transaction(&tx)?;

    let move_result = move_dir(&source, &target);
    if let Err(err) = move_result {
        tx.status = TransactionStatus::Failed;
        tx.updated_at = Utc::now();
        tx.log.push(format!("failed: move failed: {err}"));
        append_transaction(&tx)?;
        return Err(err);
    }
    tx.log.push(format!(
        "moved: {} -> {}",
        source.display(),
        target.display()
    ));
    append_transaction(&tx)?;

    if let Err(err) = create_junction(&source, &target) {
        tx.log.push(format!(
            "junction failed: {err}; attempting automatic rollback"
        ));
        let rollback = move_dir(&target, &source);
        tx.status = TransactionStatus::Failed;
        tx.updated_at = Utc::now();
        match rollback {
            Ok(()) => tx.log.push("automatic rollback succeeded".to_string()),
            Err(rollback_err) => tx
                .log
                .push(format!("automatic rollback failed: {rollback_err}")),
        }
        append_transaction(&tx)?;
        return Err(err);
    }

    tx.status = TransactionStatus::Committed;
    tx.updated_at = Utc::now();
    tx.log.push(format!(
        "junction: {} -> {}",
        source.display(),
        target.display()
    ));
    append_transaction(&tx)?;
    Ok(tx)
}

pub fn rollback_transaction(id: &str) -> Result<RollbackResult> {
    let _file_write = acquire_file_write_lock("rollback")?;
    let mut tx = list_transactions()?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| anyhow!("transaction not found: {id}"))?;

    if tx.status == TransactionStatus::RolledBack {
        return Ok(RollbackResult {
            transaction: tx,
            restored: true,
            message: "事务已经回滚。".to_string(),
        });
    }
    if tx.status != TransactionStatus::Committed {
        bail!("only committed transactions can be rolled back");
    }

    let source = PathBuf::from(&tx.source_path);
    let target = PathBuf::from(&tx.target_path);
    if source.exists() {
        if is_reparse_point(&source)? {
            fs::remove_dir(&source)
                .with_context(|| format!("remove junction {}", source.display()))?;
            tx.log.push("removed junction at original path".to_string());
        } else {
            bail!(
                "source path exists and is not a junction: {}",
                source.display()
            );
        }
    }
    if !target.exists() {
        bail!("target path missing: {}", target.display());
    }
    move_dir(&target, &source)?;
    tx.status = TransactionStatus::RolledBack;
    tx.updated_at = Utc::now();
    tx.log.push(format!(
        "restored: {} -> {}",
        target.display(),
        source.display()
    ));
    append_transaction(&tx)?;

    Ok(RollbackResult {
        transaction: tx,
        restored: true,
        message: "已恢复到原安装目录。".to_string(),
    })
}

pub fn build_cleanup_plan(asset: &SoftwareAsset) -> Result<CleanupPlan> {
    let mut blockers = Vec::new();
    let mut candidates = Vec::new();
    let Some(root) = asset.install_location.as_deref() else {
        blockers.push("缺少安装目录，无法定位缓存。".to_string());
        return Ok(cleanup_plan(asset, candidates, blockers));
    };
    let root = PathBuf::from(root);
    if !root.exists() || !root.is_dir() {
        blockers.push("安装目录不存在或不是目录。".to_string());
        return Ok(cleanup_plan(asset, candidates, blockers));
    }
    if is_protected_path(&root) {
        blockers.push("命中系统/安全边界，禁止清理。".to_string());
        return Ok(cleanup_plan(asset, candidates, blockers));
    }

    let known_dirs = [
        ("cache", CleanupKind::Cache, "缓存目录"),
        ("Cache", CleanupKind::Cache, "缓存目录"),
        ("cached", CleanupKind::Cache, "缓存目录"),
        ("CachedData", CleanupKind::Cache, "缓存数据"),
        ("logs", CleanupKind::Log, "日志目录"),
        ("Logs", CleanupKind::Log, "日志目录"),
        ("log", CleanupKind::Log, "日志目录"),
        ("Temp", CleanupKind::Temp, "临时目录"),
        ("temp", CleanupKind::Temp, "临时目录"),
        ("tmp", CleanupKind::Temp, "临时目录"),
    ];

    for (name, kind, label) in known_dirs {
        let path = root.join(name);
        push_cleanup_candidate(asset, &root, &mut candidates, kind, label, path)?;
    }

    Ok(cleanup_plan(asset, candidates, blockers))
}

pub fn execute_cleanup(asset: &SoftwareAsset, candidate_ids: &[String]) -> Result<CleanupResult> {
    let _file_write = acquire_file_write_lock("cleanup")?;
    if candidate_ids.is_empty() {
        bail!("未选择清理项");
    }
    let plan = build_cleanup_plan(asset)?;
    if !plan.blockers.is_empty() {
        bail!("cleanup plan has blockers: {}", plan.blockers.join("；"));
    }
    let selected: Vec<_> = plan
        .candidates
        .into_iter()
        .filter(|candidate| candidate_ids.iter().any(|id| id == &candidate.id))
        .collect();
    if selected.is_empty() {
        bail!("未找到可执行的清理项");
    }

    let mut removed_bytes = 0u64;
    let mut items = Vec::new();
    for candidate in selected {
        let path = PathBuf::from(&candidate.path);
        match remove_cleanup_path(&path) {
            Ok(()) => {
                removed_bytes = removed_bytes.saturating_add(candidate.estimated_bytes);
                items.push(CleanupItemResult {
                    candidate,
                    removed: true,
                    message: "已清理。".to_string(),
                });
            }
            Err(err) => items.push(CleanupItemResult {
                candidate,
                removed: false,
                message: err.to_string(),
            }),
        }
    }

    Ok(CleanupResult {
        asset_id: asset.id.clone(),
        asset_name: asset.name.clone(),
        removed_bytes,
        items,
        completed_at: Utc::now(),
    })
}

pub fn list_transactions() -> Result<Vec<MigrationTransaction>> {
    let _log = acquire_transaction_log_read_lock()?;
    let path = transaction_log_path()?;
    read_transactions_from_path(&path)
}

fn read_transactions_from_path(path: &Path) -> Result<Vec<MigrationTransaction>> {
    if !path.exists() {
        return Ok(Vec::new());
    }
    let file = fs::File::open(&path).with_context(|| format!("open {}", path.display()))?;
    let reader = BufReader::new(file);
    let mut latest = BTreeMap::<String, MigrationTransaction>::new();
    for line in reader.lines().map_while(Result::ok) {
        if line.trim().is_empty() {
            continue;
        }
        if let Ok(tx) = serde_json::from_str::<MigrationTransaction>(&line) {
            latest.insert(tx.id.clone(), tx);
        }
    }
    let mut items: Vec<_> = latest.into_values().collect();
    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(items)
}

fn append_transaction(tx: &MigrationTransaction) -> Result<()> {
    let _log = acquire_transaction_log_write_lock()?;
    let path = transaction_log_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    rotate_transaction_log_if_needed(&path)?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .with_context(|| format!("open {}", path.display()))?;
    writeln!(file, "{}", serde_json::to_string(tx)?)?;
    Ok(())
}

fn rotate_transaction_log_if_needed(path: &Path) -> Result<()> {
    let Ok(metadata) = fs::metadata(path) else {
        return Ok(());
    };
    if metadata.len() < transaction_log_rotate_bytes() {
        return Ok(());
    }

    let latest = read_transactions_from_path(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| anyhow!("transaction log has no parent directory"))?;
    fs::create_dir_all(parent)?;

    let archive = parent.join(format!(
        "transactions-{}-{}.jsonl",
        Utc::now().format("%Y%m%d%H%M%S"),
        Uuid::new_v4()
    ));
    fs::rename(path, &archive).with_context(|| {
        format!(
            "rotate transaction log {} -> {}",
            path.display(),
            archive.display()
        )
    })?;

    let mut compacted = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(path)
        .with_context(|| format!("open compacted {}", path.display()))?;
    for tx in latest {
        writeln!(compacted, "{}", serde_json::to_string(&tx)?)?;
    }

    prune_transaction_archives(parent)?;
    Ok(())
}

fn prune_transaction_archives(parent: &Path) -> Result<()> {
    let mut archives = Vec::new();
    for entry in fs::read_dir(parent)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("transactions-") && name.ends_with(".jsonl") {
            archives.push((name, entry.path()));
        }
    }
    archives.sort_by(|left, right| right.0.cmp(&left.0));
    for (_, path) in archives.into_iter().skip(TRANSACTION_LOG_MAX_ARCHIVES) {
        let _ = fs::remove_file(path);
    }
    Ok(())
}

fn transaction_log_rotate_bytes() -> u64 {
    std::env::var("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|value| *value > 0)
        .unwrap_or(DEFAULT_TRANSACTION_LOG_ROTATE_BYTES)
}

fn transaction_log_path() -> Result<PathBuf> {
    Ok(data_dir()?.join("transactions.jsonl"))
}

fn file_write_lock_path() -> Result<PathBuf> {
    Ok(data_dir()?.join("operation.lock"))
}

fn data_dir() -> Result<PathBuf> {
    if let Some(dir) = std::env::var_os("BLUETIDY_DATA_DIR") {
        return Ok(PathBuf::from(dir));
    }
    let dir = dirs::data_dir()
        .or_else(|| std::env::var_os("APPDATA").map(PathBuf::from))
        .ok_or_else(|| anyhow!("cannot locate APPDATA directory"))?;
    Ok(dir.join("BlueTidy"))
}

struct FileWriteLock {
    _guard: MutexGuard<'static, ()>,
    path: PathBuf,
}

impl Drop for FileWriteLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn acquire_file_write_lock(operation: &str) -> Result<FileWriteLock> {
    let guard = acquire_mutex(&FILE_WRITE_LOCK, "file write")?;
    let path = file_write_lock_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    remove_stale_file_write_lock(&path)?;
    match OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut file) => {
            writeln!(file, "operation={operation}")?;
            writeln!(file, "pid={}", std::process::id())?;
            writeln!(file, "created_at={}", Utc::now().to_rfc3339())?;
            Ok(FileWriteLock {
                _guard: guard,
                path,
            })
        }
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
            bail!("已有 BlueTidy 文件操作正在执行，请等待完成后重试。")
        }
        Err(err) => Err(err).with_context(|| format!("create operation lock {}", path.display())),
    }
}

fn remove_stale_file_write_lock(path: &Path) -> Result<()> {
    let Ok(metadata) = fs::metadata(path) else {
        return Ok(());
    };
    let Ok(modified) = metadata.modified() else {
        return Ok(());
    };
    if modified.elapsed().unwrap_or(Duration::ZERO).as_secs() > FILE_WRITE_LOCK_STALE_SECS {
        fs::remove_file(path)
            .with_context(|| format!("remove stale file write lock {}", path.display()))?;
    }
    Ok(())
}

fn acquire_transaction_log_read_lock() -> Result<RwLockReadGuard<'static, ()>> {
    TRANSACTION_LOG_LOCK
        .get_or_init(|| RwLock::new(()))
        .read()
        .map_err(|_| anyhow!("transaction log lock poisoned"))
}

fn acquire_transaction_log_write_lock() -> Result<RwLockWriteGuard<'static, ()>> {
    TRANSACTION_LOG_LOCK
        .get_or_init(|| RwLock::new(()))
        .write()
        .map_err(|_| anyhow!("transaction log lock poisoned"))
}

fn acquire_mutex(
    lock: &'static OnceLock<Mutex<()>>,
    name: &str,
) -> Result<MutexGuard<'static, ()>> {
    lock.get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| anyhow!("{name} lock poisoned"))
}

fn move_dir(source: &Path, target: &Path) -> Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    match fs::rename(source, target) {
        Ok(()) => Ok(()),
        Err(rename_err) => {
            copy_dir_all(source, target)
                .with_context(|| format!("copy fallback after rename failed: {rename_err}"))?;
            fs::remove_dir_all(source)
                .with_context(|| format!("remove original after copy {}", source.display()))?;
            Ok(())
        }
    }
}

fn copy_dir_all(source: &Path, target: &Path) -> Result<()> {
    fs::create_dir_all(target)?;
    for entry in WalkDir::new(source) {
        let entry = entry?;
        let relative = entry.path().strip_prefix(source)?;
        let dest = target.join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&dest)?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::copy(entry.path(), &dest)
                .with_context(|| format!("copy {}", entry.path().display()))?;
        }
    }
    Ok(())
}

fn create_junction(link: &Path, target: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        let mut command = Command::new("cmd");
        command.args(["/C", "mklink", "/J"]).arg(link).arg(target);
        configure_no_window(&mut command);
        let output = command.output().context("spawn mklink")?;
        if output.status.success() {
            return Ok(());
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        bail!("mklink failed: {stderr}{stdout}");
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(target, link).context("create symlink")
    }
}

fn cleanup_plan(
    asset: &SoftwareAsset,
    candidates: Vec<CleanupCandidate>,
    blockers: Vec<String>,
) -> CleanupPlan {
    let total_bytes = candidates
        .iter()
        .fold(0u64, |sum, item| sum.saturating_add(item.estimated_bytes));
    CleanupPlan {
        asset_id: asset.id.clone(),
        asset_name: asset.name.clone(),
        candidates,
        total_bytes,
        blockers,
        created_at: Utc::now(),
    }
}

fn push_cleanup_candidate(
    asset: &SoftwareAsset,
    root: &Path,
    candidates: &mut Vec<CleanupCandidate>,
    kind: CleanupKind,
    label: &str,
    path: PathBuf,
) -> Result<()> {
    if !path.exists() || !path.is_dir() {
        return Ok(());
    }
    if is_reparse_point(&path).unwrap_or(false) {
        return Ok(());
    }
    if !is_same_or_child(&path, root) || path == root {
        return Ok(());
    }
    let estimated_bytes = dir_size(&path).unwrap_or(0);
    if estimated_bytes == 0 {
        return Ok(());
    }
    let normalized = path.display().to_string().to_lowercase();
    if candidates
        .iter()
        .any(|item| item.path.to_lowercase() == normalized)
    {
        return Ok(());
    }
    candidates.push(CleanupCandidate {
        id: cleanup_candidate_id(asset, &path),
        asset_id: asset.id.clone(),
        asset_name: asset.name.clone(),
        kind,
        label: label.to_string(),
        path: path.display().to_string(),
        estimated_bytes,
        confidence: ConfidenceScore {
            value: 82,
            reasons: vec!["命中缓存/日志/临时目录规则。".to_string()],
        },
        warnings: vec!["仅删除目录内容，不卸载软件。".to_string()],
    });
    Ok(())
}

fn cleanup_candidate_id(asset: &SoftwareAsset, path: &Path) -> String {
    let text = format!("{}|{}", asset.id, path.display());
    Uuid::new_v5(&Uuid::NAMESPACE_URL, text.as_bytes()).to_string()
}

fn remove_cleanup_path(path: &Path) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    if !path.is_dir() {
        bail!("清理项不是目录：{}", path.display());
    }
    if is_reparse_point(path).unwrap_or(false) {
        bail!("联接/符号链接已跳过：{}", path.display());
    }
    for entry in fs::read_dir(path).with_context(|| format!("read {}", path.display()))? {
        let entry = entry?;
        let child = entry.path();
        if is_reparse_point(&child).unwrap_or(false) {
            bail!("包含联接/符号链接，已跳过：{}", child.display());
        }
        if child.is_dir() {
            fs::remove_dir_all(&child).with_context(|| format!("remove {}", child.display()))?;
        } else {
            fs::remove_file(&child).with_context(|| format!("remove {}", child.display()))?;
        }
    }
    Ok(())
}

fn configure_no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn dir_size(path: &Path) -> Result<u64> {
    if !path.exists() {
        return Ok(0);
    }
    let mut total = 0u64;
    for entry in WalkDir::new(path).into_iter().filter_map(Result::ok) {
        if entry.file_type().is_file() {
            total = total.saturating_add(entry.metadata().map(|m| m.len()).unwrap_or(0));
        }
    }
    Ok(total)
}

fn safe_dir_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "BlueTidy-App".to_string()
    } else {
        trimmed.to_string()
    }
}

fn human_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "KB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut unit = 0usize;
    while value >= 1024.0 && unit < UNITS.len() - 1 {
        value /= 1024.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{} {}", bytes, UNITS[unit])
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

fn same_volume(a: &Path, b: &Path) -> bool {
    volume_prefix(a)
        .is_some_and(|left| volume_prefix(b).is_some_and(|right| left.eq_ignore_ascii_case(&right)))
}

fn volume_prefix(path: &Path) -> Option<String> {
    let text = path.display().to_string();
    if text.len() >= 2 && text.as_bytes()[1] == b':' {
        return Some(text[..2].to_string());
    }
    None
}

fn is_same_or_child(candidate: &Path, parent: &Path) -> bool {
    let Ok(candidate) = candidate.canonicalize() else {
        return false;
    };
    let Ok(parent) = parent.canonicalize() else {
        return false;
    };
    candidate == parent || candidate.starts_with(parent)
}

fn requires_admin(source: &Path) -> bool {
    let lower = source
        .display()
        .to_string()
        .replace('/', "\\")
        .to_lowercase();
    lower.contains("\\program files") || lower.contains("\\programdata")
}

fn is_protected_path(path: &Path) -> bool {
    let lower = path.display().to_string().replace('/', "\\").to_lowercase();
    let windir = std::env::var("WINDIR")
        .unwrap_or_else(|_| "C:\\Windows".to_string())
        .to_lowercase();
    lower == windir
        || lower.starts_with(&(windir + "\\"))
        || lower.contains("\\windows\\")
        || lower.contains("\\system32")
        || lower.contains("\\syswow64")
        || lower.contains("\\drivers")
        || lower.contains("\\windowsapps")
}

fn is_reparse_point(path: &Path) -> Result<bool> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        Ok(fs::symlink_metadata(path)?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0)
    }
    #[cfg(not(windows))]
    {
        Ok(fs::symlink_metadata(path)?.file_type().is_symlink())
    }
}

fn available_space(path: &Path) -> Result<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let root = volume_root(path).unwrap_or_else(|| path.to_path_buf());
        let mut wide: Vec<u16> = root.as_os_str().encode_wide().collect();
        wide.push(0);
        let mut available = 0u64;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut available as *mut u64,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            bail!("GetDiskFreeSpaceExW failed");
        }
        Ok(available)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(u64::MAX)
    }
}

fn volume_root(path: &Path) -> Option<PathBuf> {
    let text = path.display().to_string();
    if text.len() >= 2 && text.as_bytes()[1] == b':' {
        return Some(PathBuf::from(format!("{}\\", &text[..2])));
    }
    None
}

fn running_process_for_asset(asset: &SoftwareAsset) -> Option<String> {
    let mut names = Vec::new();
    if let Some(uninstall) = asset.uninstall_string.as_deref() {
        if let Some(name) = exe_name_from_text(uninstall) {
            names.push(name);
        }
    }
    if let Some(icon) = asset.display_icon.as_deref() {
        if let Some(name) = exe_name_from_text(icon) {
            names.push(name);
        }
    }
    let normalized_asset_name = normalize_process_name(&asset.name);
    names.retain(|name| {
        let lower = name.to_lowercase();
        lower != "uninstall.exe" && lower != "unins000.exe" && !lower.contains("uninstall")
    });
    if names.is_empty() && normalized_asset_name.len() >= 4 {
        names.push(format!("{normalized_asset_name}.exe"));
    }
    if names.is_empty() {
        return None;
    }
    let running = running_process_names().ok()?;
    names.into_iter().find(|candidate| {
        running
            .iter()
            .any(|item| item.eq_ignore_ascii_case(candidate))
    })
}

fn exe_name_from_text(text: &str) -> Option<String> {
    let cleaned = text
        .split(',')
        .next()
        .unwrap_or(text)
        .trim()
        .trim_matches('"')
        .to_string();
    let path = Path::new(&cleaned);
    path.file_name()
        .and_then(|s| s.to_str())
        .filter(|name| name.to_lowercase().ends_with(".exe"))
        .map(ToOwned::to_owned)
}

fn normalize_process_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>()
        .to_lowercase()
}

fn running_process_names() -> Result<Vec<String>> {
    #[cfg(windows)]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };

        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == INVALID_HANDLE_VALUE {
            bail!("CreateToolhelp32Snapshot failed");
        }
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            cntUsage: 0,
            th32ProcessID: 0,
            th32DefaultHeapID: 0,
            th32ModuleID: 0,
            cntThreads: 0,
            th32ParentProcessID: 0,
            pcPriClassBase: 0,
            dwFlags: 0,
            szExeFile: [0; 260],
        };
        let mut names = Vec::new();
        let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) };
        while ok != 0 {
            let len = entry
                .szExeFile
                .iter()
                .position(|c| *c == 0)
                .unwrap_or(entry.szExeFile.len());
            if len > 0 {
                names.push(
                    OsString::from_wide(&entry.szExeFile[..len])
                        .to_string_lossy()
                        .to_string(),
                );
            }
            ok = unsafe { Process32NextW(snapshot, &mut entry) };
        }
        unsafe { CloseHandle(snapshot) };
        Ok(names)
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bluetidy_asset_model::{
        CleanupKind, ConfidenceScore, InstallKind, MigrationCapability, RiskLevel,
    };

    static TEST_ENV_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

    fn test_asset(source: &Path) -> SoftwareAsset {
        SoftwareAsset {
            id: "asset-test".to_string(),
            name: "Example Tool".to_string(),
            publisher: Some("BlueTidy Tests".to_string()),
            version: Some("1.0".to_string()),
            install_location: Some(source.display().to_string()),
            on_system_drive: false,
            uninstall_string: None,
            display_icon: None,
            size_bytes: 0,
            sources: Vec::new(),
            install_kind: InstallKind::Exe,
            risk: RiskLevel::Low,
            confidence: ConfidenceScore {
                value: 90,
                reasons: vec!["test".to_string()],
            },
            migration: MigrationCapability {
                support: MigrationSupport::Safe,
                reason: "test".to_string(),
                confidence: ConfidenceScore {
                    value: 90,
                    reasons: vec!["test".to_string()],
                },
                estimated_bytes: 0,
                blockers: Vec::new(),
            },
            registry_key: None,
        }
    }

    fn with_test_env<T>(data_dir: &Path, rotate_bytes: Option<u64>, f: impl FnOnce() -> T) -> T {
        let _guard = TEST_ENV_LOCK.get_or_init(|| Mutex::new(())).lock().unwrap();
        let old_data_dir = std::env::var_os("BLUETIDY_DATA_DIR");
        let old_rotate = std::env::var_os("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES");
        std::env::set_var("BLUETIDY_DATA_DIR", data_dir);
        if let Some(bytes) = rotate_bytes {
            std::env::set_var("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES", bytes.to_string());
        } else {
            std::env::remove_var("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES");
        }

        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));

        if let Some(value) = old_data_dir {
            std::env::set_var("BLUETIDY_DATA_DIR", value);
        } else {
            std::env::remove_var("BLUETIDY_DATA_DIR");
        }
        if let Some(value) = old_rotate {
            std::env::set_var("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES", value);
        } else {
            std::env::remove_var("BLUETIDY_TRANSACTION_LOG_ROTATE_BYTES");
        }

        match result {
            Ok(value) => value,
            Err(payload) => std::panic::resume_unwind(payload),
        }
    }

    fn sample_transaction(id: &str, status: TransactionStatus) -> MigrationTransaction {
        let now = Utc::now();
        MigrationTransaction {
            id: id.to_string(),
            plan_id: "plan-test".to_string(),
            asset_id: "asset-test".to_string(),
            asset_name: "Example Tool".to_string(),
            source_path: "C:\\Example\\Tool".to_string(),
            target_path: "D:\\Moved\\Tool".to_string(),
            junction_path: "C:\\Example\\Tool".to_string(),
            status,
            created_at: now,
            updated_at: now,
            log: vec!["test".to_string()],
        }
    }

    #[test]
    fn builds_plan_with_target_name() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source");
        let target = temp.path().join("target");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&target).unwrap();
        let plan = build_migration_plan(&test_asset(&source), &target).unwrap();
        assert!(plan.target_path.ends_with("Example Tool"));
        assert!(plan.blockers.is_empty());
    }

    #[test]
    fn blocks_target_inside_source() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source");
        let target = source.join("nested");
        fs::create_dir_all(&target).unwrap();
        let plan = build_migration_plan(&test_asset(&source), &target).unwrap();
        assert!(plan.blockers.iter().any(|b| b.contains("源目录内")));
    }

    #[test]
    fn bytes_formatter_is_human_readable() {
        assert_eq!(human_bytes(0), "0 B");
        assert_eq!(human_bytes(1024), "1.0 KB");
    }

    #[test]
    fn executes_and_rolls_back_temp_directory() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("data");
        let source = temp.path().join("source-app");
        let target_root = temp.path().join("moved");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&target_root).unwrap();
        fs::create_dir_all(&data).unwrap();
        fs::write(source.join("app.exe"), b"demo").unwrap();

        with_test_env(&data, None, || {
            let plan = build_migration_plan(&test_asset(&source), &target_root).unwrap();
            assert!(plan.blockers.is_empty());

            let tx = execute_migration(plan).unwrap();
            assert_eq!(tx.status, TransactionStatus::Committed);
            assert!(Path::new(&tx.target_path).join("app.exe").exists());
            assert!(source.exists());

            let result = rollback_transaction(&tx.id).unwrap();
            assert!(result.restored);
            assert!(source.join("app.exe").exists());
            assert!(!Path::new(&tx.target_path).exists());
        });
    }

    #[test]
    fn transaction_log_rotates_and_compacts_latest_state() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("data");
        fs::create_dir_all(&data).unwrap();

        with_test_env(&data, Some(1), || {
            let mut tx = sample_transaction("tx-rotate", TransactionStatus::Pending);
            append_transaction(&tx).unwrap();
            tx.status = TransactionStatus::Committed;
            tx.updated_at = Utc::now();
            tx.log.push("committed".to_string());
            append_transaction(&tx).unwrap();

            let active = transaction_log_path().unwrap();
            assert!(active.exists());
            let archives: Vec<_> = fs::read_dir(&data)
                .unwrap()
                .filter_map(|entry| entry.ok())
                .filter(|entry| {
                    let name = entry.file_name().to_string_lossy().to_string();
                    name.starts_with("transactions-") && name.ends_with(".jsonl")
                })
                .collect();
            assert!(!archives.is_empty());

            let latest = list_transactions().unwrap();
            assert_eq!(latest.len(), 1);
            assert_eq!(latest[0].id, "tx-rotate");
            assert_eq!(latest[0].status, TransactionStatus::Committed);
        });
    }

    #[test]
    fn listing_transactions_ignores_file_write_lock_file() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path().join("data");
        fs::create_dir_all(&data).unwrap();

        with_test_env(&data, None, || {
            let tx = sample_transaction("tx-read", TransactionStatus::Committed);
            append_transaction(&tx).unwrap();
            fs::write(file_write_lock_path().unwrap(), "operation=migration\n").unwrap();

            let latest = list_transactions().unwrap();
            assert_eq!(latest.len(), 1);
            assert_eq!(latest[0].id, "tx-read");
        });
    }

    #[test]
    fn cleanup_plan_finds_and_cleans_known_dirs() {
        let temp = tempfile::tempdir().unwrap();
        let source = temp.path().join("source-app");
        let cache = source.join("Cache");
        let logs = source.join("Logs");
        fs::create_dir_all(&cache).unwrap();
        fs::create_dir_all(&logs).unwrap();
        fs::write(source.join("app.exe"), b"demo").unwrap();
        fs::write(cache.join("blob.bin"), vec![1u8; 16]).unwrap();
        fs::write(logs.join("app.log"), vec![2u8; 8]).unwrap();

        let asset = test_asset(&source);
        let plan = build_cleanup_plan(&asset).unwrap();
        assert_eq!(plan.candidates.len(), 2);
        assert_eq!(plan.total_bytes, 24);

        let cache_id = plan
            .candidates
            .iter()
            .find(|candidate| candidate.kind == CleanupKind::Cache)
            .unwrap()
            .id
            .clone();
        let result = execute_cleanup(&asset, &[cache_id]).unwrap();
        assert_eq!(result.removed_bytes, 16);
        assert!(source.join("app.exe").exists());
        assert!(cache.exists());
        assert!(!cache.join("blob.bin").exists());
        assert!(logs.join("app.log").exists());
    }

    #[test]
    fn cleanup_blocks_missing_install_location() {
        let temp = tempfile::tempdir().unwrap();
        let mut asset = test_asset(temp.path());
        asset.install_location = None;

        let plan = build_cleanup_plan(&asset).unwrap();
        assert!(plan.candidates.is_empty());
        assert!(plan
            .blockers
            .iter()
            .any(|item| item.contains("缺少安装目录")));
    }
}
