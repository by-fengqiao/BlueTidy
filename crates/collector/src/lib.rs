use std::collections::{hash_map::DefaultHasher, BTreeMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use bluetidy_asset_model::{
    AssetDetail, AssetSource, ConfidenceScore, InstallKind, MigrationCapability, MigrationSupport,
    RiskLevel, ScanResult, ScanStats, SoftwareAsset,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::Value;
use walkdir::WalkDir;

#[cfg(windows)]
use winreg::{enums::*, RegKey};

pub fn scan_assets() -> Result<ScanResult> {
    let started = Instant::now();
    let mut assets = BTreeMap::<String, SoftwareAsset>::new();

    #[cfg(windows)]
    collect_registry_assets(&mut assets)?;

    collect_start_menu_assets(&mut assets);
    collect_scoop_assets(&mut assets);
    collect_steam_assets(&mut assets);
    collect_epic_assets(&mut assets);
    collect_xbox_assets(&mut assets);
    collect_msix_assets(&mut assets);
    collect_winget_assets(&mut assets);

    let mut list: Vec<_> = assets.into_values().collect();
    list.sort_by(|a, b| {
        support_rank(&a.migration.support)
            .cmp(&support_rank(&b.migration.support))
            .then_with(|| b.size_bytes.cmp(&a.size_bytes))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let stats = ScanStats {
        total: list.len(),
        migratable: list
            .iter()
            .filter(|a| a.migration.support == MigrationSupport::Safe)
            .count(),
        cautious: list
            .iter()
            .filter(|a| a.migration.support == MigrationSupport::Caution)
            .count(),
        blocked: list
            .iter()
            .filter(|a| a.migration.support == MigrationSupport::Blocked)
            .count(),
        duration_ms: started.elapsed().as_millis(),
    };

    Ok(ScanResult {
        scanned_at: Utc::now(),
        assets: list,
        stats,
    })
}

pub fn asset_detail(asset: &SoftwareAsset) -> AssetDetail {
    let mut cache_dirs = Vec::new();
    let mut notes = Vec::new();
    if let Some(root) = asset.install_location.as_ref() {
        let root_path = Path::new(root);
        for name in ["cache", "Cache", "logs", "Logs", "temp", "Temp"] {
            let p = root_path.join(name);
            if p.exists() {
                cache_dirs.push(p.display().to_string());
            }
        }
    }

    match asset.migration.support {
        MigrationSupport::Safe => notes.push("目录明确，未命中安全边界。".to_string()),
        MigrationSupport::Caution => notes.push("可生成计划，先看警告。".to_string()),
        MigrationSupport::Blocked => notes.push("暂不提供迁移入口。".to_string()),
        MigrationSupport::Unknown => notes.push("信息不足，需补充规则。".to_string()),
    }

    if asset.install_kind == InstallKind::Msi {
        notes.push("MSI 可用目录迁移 + 原路径联接。".to_string());
    }

    let registry_evidence = asset
        .registry_key
        .iter()
        .map(|k| format!("Uninstall registry key: {k}"))
        .collect();

    AssetDetail {
        asset: asset.clone(),
        cache_dirs,
        startup_entries: Vec::new(),
        registry_evidence,
        notes,
    }
}

fn support_rank(support: &MigrationSupport) -> u8 {
    match support {
        MigrationSupport::Safe => 0,
        MigrationSupport::Caution => 1,
        MigrationSupport::Blocked => 2,
        MigrationSupport::Unknown => 3,
    }
}

#[cfg(windows)]
fn collect_registry_assets(out: &mut BTreeMap<String, SoftwareAsset>) -> Result<()> {
    let roots = [
        (
            RegKey::predef(HKEY_LOCAL_MACHINE),
            "HKLM",
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            RegKey::predef(HKEY_LOCAL_MACHINE),
            "HKLM",
            "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            RegKey::predef(HKEY_CURRENT_USER),
            "HKCU",
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
    ];

    for (hive, hive_name, path) in roots {
        let Ok(uninstall) = hive.open_subkey(path) else {
            continue;
        };
        for key_name in uninstall.enum_keys().flatten() {
            let Ok(key) = uninstall.open_subkey(&key_name) else {
                continue;
            };
            let Some(name) = reg_string(&key, "DisplayName") else {
                continue;
            };
            if is_noise_name(&name) {
                continue;
            }

            let version = reg_string(&key, "DisplayVersion");
            let publisher = reg_string(&key, "Publisher");
            let uninstall_string = reg_string(&key, "UninstallString");
            let display_icon = reg_string(&key, "DisplayIcon");
            let install_location = reg_string(&key, "InstallLocation")
                .and_then(|p| clean_pathish(&p))
                .or_else(|| display_icon.as_deref().and_then(infer_icon_parent));
            let estimated_kb = reg_u32(&key, "EstimatedSize").unwrap_or(0) as u64;
            let install_kind = infer_install_kind(
                &key,
                install_location.as_deref(),
                uninstall_string.as_deref(),
            );
            let registry_key = format!("{hive_name}\\{path}\\{key_name}");
            let id = asset_id(&name, install_location.as_deref(), Some(&registry_key));
            let mut asset = SoftwareAsset {
                id: id.clone(),
                name,
                publisher,
                version,
                install_location,
                on_system_drive: false,
                uninstall_string,
                display_icon,
                size_bytes: estimated_kb.saturating_mul(1024),
                sources: vec![AssetSource::RegistryUninstall],
                install_kind,
                risk: RiskLevel::Medium,
                confidence: ConfidenceScore {
                    value: 0,
                    reasons: Vec::new(),
                },
                migration: MigrationCapability {
                    support: MigrationSupport::Unknown,
                    reason: String::new(),
                    confidence: ConfidenceScore {
                        value: 0,
                        reasons: Vec::new(),
                    },
                    estimated_bytes: estimated_kb.saturating_mul(1024),
                    blockers: Vec::new(),
                },
                registry_key: Some(registry_key),
            };
            finalize_asset(&mut asset);
            merge_asset(out, asset);
        }
    }
    Ok(())
}

fn collect_start_menu_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    for root in start_menu_roots() {
        if !root.exists() {
            continue;
        }
        for entry in WalkDir::new(root).max_depth(5).into_iter().flatten() {
            let path = entry.path();
            if !path.is_file() || path.extension().and_then(|s| s.to_str()) != Some("lnk") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if let Some(asset) = shortcut_asset_from_path(path, stem) {
                merge_asset(out, asset);
            }
        }
    }
}

fn shortcut_asset_from_path(path: &Path, stem: &str) -> Option<SoftwareAsset> {
    let name = stem.trim();
    if name.is_empty() || is_noise_name(name) {
        return None;
    }

    let target_path = resolve_shortcut_target(path);
    let install_location = target_path
        .as_deref()
        .and_then(install_location_from_shortcut_target);
    let display_icon = target_path
        .as_ref()
        .map(|target| target.display().to_string());
    let size_bytes = install_location
        .as_deref()
        .and_then(|root| dir_size(Path::new(root)).ok())
        .unwrap_or(0);
    let install_kind = if target_path.as_deref().is_some_and(is_executable_path) {
        InstallKind::Exe
    } else {
        InstallKind::Unknown
    };
    let evidence = path.display().to_string();
    let id = asset_id(name, install_location.as_deref(), Some(&evidence));
    let mut asset = SoftwareAsset {
        id,
        name: name.to_string(),
        publisher: None,
        version: None,
        install_location,
        on_system_drive: false,
        uninstall_string: None,
        display_icon,
        size_bytes,
        sources: vec![AssetSource::StartMenuShortcut],
        install_kind,
        risk: RiskLevel::Blocked,
        confidence: ConfidenceScore {
            value: 25,
            reasons: vec!["来自开始菜单。".to_string()],
        },
        migration: MigrationCapability {
            support: MigrationSupport::Blocked,
            reason: "缺少可信目录，不能迁移。".to_string(),
            confidence: ConfidenceScore {
                value: 20,
                reasons: vec!["快捷方式未解析目标路径。".to_string()],
            },
            estimated_bytes: size_bytes,
            blockers: vec!["缺少安装目录".to_string()],
        },
        registry_key: None,
    };
    finalize_asset(&mut asset);
    Some(asset)
}

fn collect_scoop_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    for apps_root in scoop_roots() {
        if !apps_root.exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&apps_root) else {
            continue;
        };
        for entry in entries.flatten() {
            let app_dir = entry.path();
            if !app_dir.is_dir() {
                continue;
            }
            let Some(name) = app_dir.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            let current = app_dir.join("current");
            let install_location = if current.exists() {
                current
            } else {
                app_dir.clone()
            };
            let id = asset_id(
                name,
                Some(&install_location.display().to_string()),
                Some("scoop"),
            );
            let mut asset = SoftwareAsset {
                id,
                name: name.to_string(),
                publisher: Some("Scoop".to_string()),
                version: None,
                install_location: Some(install_location.display().to_string()),
                on_system_drive: false,
                uninstall_string: Some(format!("scoop uninstall {name}")),
                display_icon: None,
                size_bytes: 0,
                sources: vec![AssetSource::Scoop],
                install_kind: InstallKind::Scoop,
                risk: RiskLevel::Blocked,
                confidence: ConfidenceScore {
                    value: 70,
                    reasons: vec!["来自 Scoop apps 目录。".to_string()],
                },
                migration: MigrationCapability {
                    support: MigrationSupport::Blocked,
                    reason: "Scoop 管理，暂不搬迁。".to_string(),
                    confidence: ConfidenceScore {
                        value: 80,
                        reasons: vec!["优先使用 Scoop 迁移/重装。".to_string()],
                    },
                    estimated_bytes: 0,
                    blockers: vec!["Scoop Provider 暂不支持真实迁移".to_string()],
                },
                registry_key: None,
            };
            finalize_asset(&mut asset);
            merge_asset(out, asset);
        }
    }
}

fn collect_steam_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    let libraries = steam_libraries();
    for library in libraries {
        let steamapps = library.join("steamapps");
        if !steamapps.exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if !file_name.starts_with("appmanifest_")
                || path.extension().and_then(|value| value.to_str()) != Some("acf")
            {
                continue;
            }
            if let Some(asset) = steam_asset_from_manifest(&library, &path) {
                merge_asset(out, asset);
            }
        }
    }
}

fn steam_asset_from_manifest(library: &Path, manifest_path: &Path) -> Option<SoftwareAsset> {
    let text = std::fs::read_to_string(manifest_path).ok()?;
    let manifest = parse_vdf_key_values(&text);
    let name = manifest.get("name")?.trim();
    let install_dir = manifest.get("installdir")?.trim();
    if name.is_empty() || install_dir.is_empty() || is_noise_name(name) {
        return None;
    }

    let app_id = manifest.get("appid").cloned().unwrap_or_default();
    let install_location = library.join("steamapps").join("common").join(install_dir);
    if !install_location.exists() || !install_location.is_dir() {
        return None;
    }
    let size_bytes = manifest
        .get("SizeOnDisk")
        .and_then(|value| value.parse::<u64>().ok())
        .filter(|value| *value > 0)
        .or_else(|| dir_size(&install_location).ok())
        .unwrap_or(0);
    let uninstall_string = if app_id.is_empty() {
        None
    } else {
        Some(format!("steam://uninstall/{app_id}"))
    };
    let evidence = manifest_path.display().to_string();
    let id = asset_id(
        name,
        Some(&install_location.display().to_string()),
        Some(&evidence),
    );
    let mut asset = SoftwareAsset {
        id,
        name: name.to_string(),
        publisher: Some("Steam".to_string()),
        version: None,
        install_location: Some(install_location.display().to_string()),
        on_system_drive: false,
        uninstall_string,
        display_icon: None,
        size_bytes,
        sources: vec![AssetSource::Steam],
        install_kind: InstallKind::Exe,
        risk: RiskLevel::Medium,
        confidence: ConfidenceScore {
            value: 0,
            reasons: Vec::new(),
        },
        migration: MigrationCapability {
            support: MigrationSupport::Unknown,
            reason: String::new(),
            confidence: ConfidenceScore {
                value: 0,
                reasons: Vec::new(),
            },
            estimated_bytes: size_bytes,
            blockers: Vec::new(),
        },
        registry_key: None,
    };
    finalize_asset(&mut asset);
    Some(asset)
}

fn collect_epic_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    for root in epic_manifest_roots() {
        if !root.exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) != Some("item") {
                continue;
            }
            if let Some(asset) = epic_asset_from_manifest(&path) {
                merge_asset(out, asset);
            }
        }
    }
}

fn epic_asset_from_manifest(path: &Path) -> Option<SoftwareAsset> {
    let text = std::fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    let name = value
        .get("DisplayName")
        .or_else(|| value.get("AppName"))
        .and_then(Value::as_str)?
        .trim();
    let install_location = value.get("InstallLocation").and_then(Value::as_str)?.trim();
    if name.is_empty() || install_location.is_empty() || is_noise_name(name) {
        return None;
    }
    let install_path = PathBuf::from(install_location);
    if !install_path.exists() || !install_path.is_dir() {
        return None;
    }
    let size_bytes = value
        .get("InstallSize")
        .and_then(Value::as_u64)
        .or_else(|| dir_size(&install_path).ok())
        .unwrap_or(0);
    let id = asset_id(
        name,
        Some(install_location),
        Some(&path.display().to_string()),
    );
    let mut asset = SoftwareAsset {
        id,
        name: name.to_string(),
        publisher: Some("Epic Games".to_string()),
        version: value
            .get("AppVersionString")
            .and_then(Value::as_str)
            .map(ToString::to_string),
        install_location: Some(install_path.display().to_string()),
        on_system_drive: false,
        uninstall_string: value
            .get("AppName")
            .and_then(Value::as_str)
            .map(|app| format!("com.epicgames.launcher://apps/{app}?action=uninstall")),
        display_icon: None,
        size_bytes,
        sources: vec![AssetSource::Epic],
        install_kind: InstallKind::Exe,
        risk: RiskLevel::Medium,
        confidence: ConfidenceScore {
            value: 0,
            reasons: Vec::new(),
        },
        migration: MigrationCapability {
            support: MigrationSupport::Unknown,
            reason: String::new(),
            confidence: ConfidenceScore {
                value: 0,
                reasons: Vec::new(),
            },
            estimated_bytes: size_bytes,
            blockers: Vec::new(),
        },
        registry_key: None,
    };
    finalize_asset(&mut asset);
    Some(asset)
}

fn collect_xbox_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    for root in xbox_game_roots() {
        if !root.exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            if name.trim().is_empty() || is_noise_name(name) {
                continue;
            }
            let content = path.join("Content");
            let install_location = if content.is_dir() {
                content
            } else {
                path.clone()
            };
            let mut asset = managed_game_asset(
                name,
                "Xbox",
                AssetSource::Xbox,
                install_location,
                "Xbox/Game Pass 管理目录，暂不直接迁移。",
            );
            finalize_asset(&mut asset);
            merge_asset(out, asset);
        }
    }
}

fn collect_msix_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    #[cfg(windows)]
    {
        let Ok(text) = command_output_with_timeout(
            "powershell",
            &[
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                "Get-AppxPackage | Where-Object { -not $_.IsFramework } | Select-Object Name,PackageFullName,Publisher,Version,InstallLocation | ConvertTo-Json -Compress",
            ],
            Duration::from_secs(8),
        ) else {
            return;
        };
        for package in parse_appx_packages(&text) {
            if let Some(asset) = msix_asset_from_package(package) {
                merge_asset(out, asset);
            }
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct AppxPackage {
    name: Option<String>,
    package_full_name: Option<String>,
    publisher: Option<String>,
    version: Option<String>,
    install_location: Option<String>,
}

fn parse_appx_packages(text: &str) -> Vec<AppxPackage> {
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return Vec::new();
    };
    match value {
        Value::Array(items) => items
            .into_iter()
            .filter_map(|item| serde_json::from_value(item).ok())
            .collect(),
        Value::Object(_) => serde_json::from_value(value)
            .map(|item| vec![item])
            .unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn msix_asset_from_package(package: AppxPackage) -> Option<SoftwareAsset> {
    let name = package
        .name
        .or(package.package_full_name.clone())?
        .trim()
        .to_string();
    if name.is_empty() || is_noise_name(&name) {
        return None;
    }
    let install_location = package
        .install_location
        .filter(|value| !value.trim().is_empty());
    let id = asset_id(
        &name,
        install_location.as_deref(),
        package.package_full_name.as_deref(),
    );
    let mut asset = SoftwareAsset {
        id,
        name,
        publisher: package.publisher,
        version: package.version,
        install_location,
        on_system_drive: false,
        uninstall_string: package
            .package_full_name
            .as_ref()
            .map(|full| format!("Get-AppxPackage {full} | Remove-AppxPackage")),
        display_icon: None,
        size_bytes: 0,
        sources: vec![AssetSource::MicrosoftStore],
        install_kind: InstallKind::Msix,
        risk: RiskLevel::Blocked,
        confidence: ConfidenceScore {
            value: 0,
            reasons: Vec::new(),
        },
        migration: MigrationCapability {
            support: MigrationSupport::Unknown,
            reason: String::new(),
            confidence: ConfidenceScore {
                value: 0,
                reasons: Vec::new(),
            },
            estimated_bytes: 0,
            blockers: Vec::new(),
        },
        registry_key: None,
    };
    finalize_asset(&mut asset);
    Some(asset)
}

fn collect_winget_assets(out: &mut BTreeMap<String, SoftwareAsset>) {
    let Ok(text) = command_output_with_timeout(
        "winget",
        &["list", "--disable-interactivity"],
        Duration::from_secs(4),
    ) else {
        return;
    };
    let packages = parse_winget_list(&text);
    if packages.is_empty() {
        return;
    }

    for asset in out.values_mut() {
        let lower = asset.name.to_lowercase();
        if packages
            .iter()
            .any(|package| names_match(&lower, &package.name.to_lowercase()))
        {
            if !asset.sources.contains(&AssetSource::Winget) {
                asset.sources.push(AssetSource::Winget);
            }
        }
    }

    for package in packages {
        let lower = package.name.to_lowercase();
        let matched = out
            .values()
            .any(|asset| names_match(&asset.name.to_lowercase(), &lower));
        if matched || is_noise_name(&package.name) {
            continue;
        }
        let mut asset = SoftwareAsset {
            id: asset_id(&package.name, None, Some(&format!("winget:{}", package.id))),
            name: package.name,
            publisher: Some("Winget".to_string()),
            version: package.version,
            install_location: None,
            on_system_drive: false,
            uninstall_string: Some(format!("winget uninstall {}", package.id)),
            display_icon: None,
            size_bytes: 0,
            sources: vec![AssetSource::Winget],
            install_kind: InstallKind::Winget,
            risk: RiskLevel::Blocked,
            confidence: ConfidenceScore {
                value: 0,
                reasons: Vec::new(),
            },
            migration: MigrationCapability {
                support: MigrationSupport::Unknown,
                reason: String::new(),
                confidence: ConfidenceScore {
                    value: 0,
                    reasons: Vec::new(),
                },
                estimated_bytes: 0,
                blockers: Vec::new(),
            },
            registry_key: None,
        };
        finalize_asset(&mut asset);
        merge_asset(out, asset);
    }
}

#[derive(Debug, Clone)]
struct WingetPackage {
    name: String,
    id: String,
    version: Option<String>,
}

fn parse_winget_list(text: &str) -> Vec<WingetPackage> {
    let mut rows = Vec::new();
    let mut in_rows = false;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.chars().all(|ch| ch == '-' || ch.is_whitespace()) {
            in_rows = true;
            continue;
        }
        if !in_rows {
            continue;
        }
        let columns = split_table_columns(trimmed);
        if columns.len() < 2 {
            continue;
        }
        let name = columns[0].trim().to_string();
        let id = columns[1].trim().to_string();
        if name.len() <= 2 || id.len() <= 2 {
            continue;
        }
        rows.push(WingetPackage {
            name,
            id,
            version: columns.get(2).map(|value| value.trim().to_string()),
        });
    }
    rows
}

fn split_table_columns(line: &str) -> Vec<String> {
    let mut columns = Vec::new();
    let mut current = String::new();
    let mut space_count = 0usize;
    for ch in line.chars() {
        if ch.is_whitespace() {
            space_count += 1;
            continue;
        }
        if space_count >= 2 && !current.trim().is_empty() {
            columns.push(current.trim().to_string());
            current.clear();
        } else if space_count == 1 && !current.is_empty() {
            current.push(' ');
        }
        space_count = 0;
        current.push(ch);
    }
    if !current.trim().is_empty() {
        columns.push(current.trim().to_string());
    }
    columns
}

fn names_match(left: &str, right: &str) -> bool {
    left == right || left.contains(right) || right.contains(left)
}

fn managed_game_asset(
    name: &str,
    publisher: &str,
    source: AssetSource,
    install_location: PathBuf,
    reason: &str,
) -> SoftwareAsset {
    let size_bytes = dir_size(&install_location).unwrap_or(0);
    SoftwareAsset {
        id: asset_id(
            name,
            Some(&install_location.display().to_string()),
            Some(publisher),
        ),
        name: name.to_string(),
        publisher: Some(publisher.to_string()),
        version: None,
        install_location: Some(install_location.display().to_string()),
        on_system_drive: false,
        uninstall_string: None,
        display_icon: None,
        size_bytes,
        sources: vec![source],
        install_kind: InstallKind::Msix,
        risk: RiskLevel::Blocked,
        confidence: ConfidenceScore {
            value: 70,
            reasons: vec![reason.to_string()],
        },
        migration: MigrationCapability {
            support: MigrationSupport::Blocked,
            reason: reason.to_string(),
            confidence: ConfidenceScore {
                value: 70,
                reasons: vec![reason.to_string()],
            },
            estimated_bytes: size_bytes,
            blockers: vec!["平台托管目录暂不支持真实迁移".to_string()],
        },
        registry_key: None,
    }
}

fn command_output_with_timeout(cmd: &str, args: &[&str], timeout: Duration) -> Result<String> {
    let mut command = Command::new(cmd);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    configure_no_window(&mut command);
    let mut child = command
        .spawn()
        .with_context(|| format!("failed to spawn {cmd}"))?;
    let started = Instant::now();
    loop {
        if child.try_wait()?.is_some() {
            let output = child.wait_with_output()?;
            return Ok(String::from_utf8_lossy(&output.stdout).to_string());
        }
        if started.elapsed() > timeout {
            let _ = child.kill();
            anyhow::bail!("{cmd} timed out");
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn configure_no_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn merge_asset(out: &mut BTreeMap<String, SoftwareAsset>, asset: SoftwareAsset) {
    let key = merge_key(&asset);
    if let Some(existing) = out.get_mut(&key) {
        for source in asset.sources {
            if !existing.sources.contains(&source) {
                existing.sources.push(source);
            }
        }
        if existing.install_location.is_none() {
            existing.install_location = asset.install_location;
        }
        if existing.publisher.is_none() {
            existing.publisher = asset.publisher;
        }
        if existing.version.is_none() {
            existing.version = asset.version;
        }
        if existing.uninstall_string.is_none() {
            existing.uninstall_string = asset.uninstall_string;
        }
        if existing.display_icon.is_none() {
            existing.display_icon = asset.display_icon;
        }
        if existing.registry_key.is_none() {
            existing.registry_key = asset.registry_key;
        }
        existing.size_bytes = existing.size_bytes.max(asset.size_bytes);
        finalize_asset(existing);
    } else {
        out.insert(key, asset);
    }
}

fn finalize_asset(asset: &mut SoftwareAsset) {
    asset.on_system_drive = asset
        .install_location
        .as_deref()
        .is_some_and(is_on_system_drive_path);

    let mut reasons = Vec::new();
    if asset.sources.contains(&AssetSource::RegistryUninstall) {
        reasons.push("注册表卸载项".to_string());
    }
    if asset.sources.contains(&AssetSource::StartMenuShortcut) {
        reasons.push("开始菜单快捷方式".to_string());
    }
    if asset.sources.contains(&AssetSource::Steam) {
        reasons.push("Steam 应用清单".to_string());
    }
    if asset.sources.contains(&AssetSource::Epic) {
        reasons.push("Epic 安装清单".to_string());
    }
    if asset.sources.contains(&AssetSource::Xbox) {
        reasons.push("Xbox/Game Pass 目录".to_string());
    }
    if asset.sources.contains(&AssetSource::MicrosoftStore) {
        reasons.push("MSIX/Store 包".to_string());
    }
    if asset.sources.contains(&AssetSource::Winget) {
        reasons.push("Winget 清单".to_string());
    }
    if asset
        .install_location
        .as_deref()
        .is_some_and(|p| Path::new(p).exists())
    {
        reasons.push("安装目录存在".to_string());
    }
    if matches!(asset.install_kind, InstallKind::Msi | InstallKind::Exe) {
        reasons.push("安装类型属于 MVP 支持范围".to_string());
    }

    let mut score = 25u8;
    if asset.sources.contains(&AssetSource::RegistryUninstall) {
        score = score.saturating_add(35);
    }
    if asset.sources.contains(&AssetSource::Steam) {
        score = score.saturating_add(25);
    }
    if asset.sources.contains(&AssetSource::Epic) {
        score = score.saturating_add(25);
    }
    if asset.sources.contains(&AssetSource::Xbox) {
        score = score.saturating_add(20);
    }
    if asset.sources.contains(&AssetSource::MicrosoftStore) {
        score = score.saturating_add(20);
    }
    if asset.sources.contains(&AssetSource::Winget) {
        score = score.saturating_add(20);
    }
    if asset.sources.contains(&AssetSource::StartMenuShortcut) {
        score = score.saturating_add(15);
    }
    if asset.install_location.is_some() {
        score = score.saturating_add(25);
    }
    if matches!(asset.install_kind, InstallKind::Msi | InstallKind::Exe) {
        score = score.saturating_add(15);
    }
    asset.confidence = ConfidenceScore {
        value: score.min(100),
        reasons,
    };

    asset.migration = migration_capability(asset);
    asset.risk = match asset.migration.support {
        MigrationSupport::Safe => RiskLevel::Low,
        MigrationSupport::Caution => RiskLevel::Medium,
        MigrationSupport::Blocked => RiskLevel::Blocked,
        MigrationSupport::Unknown => RiskLevel::High,
    };
}

fn migration_capability(asset: &SoftwareAsset) -> MigrationCapability {
    let mut blockers = Vec::new();
    let Some(path) = asset.install_location.as_deref() else {
        blockers.push("缺少安装目录".to_string());
        return MigrationCapability {
            support: MigrationSupport::Blocked,
            reason: "缺少可信目录，无法建计划。".to_string(),
            confidence: ConfidenceScore {
                value: asset.confidence.value.min(40),
                reasons: vec!["install_location 为空".to_string()],
            },
            estimated_bytes: asset.size_bytes,
            blockers,
        };
    };

    let path_obj = Path::new(path);
    if !path_obj.exists() || !path_obj.is_dir() {
        blockers.push("安装目录不存在或不是目录".to_string());
    }
    if is_protected_path(path_obj) {
        blockers.push("命中系统或高风险路径".to_string());
    }
    if !matches!(asset.install_kind, InstallKind::Msi | InstallKind::Exe) {
        blockers.push("仅支持 MSI/EXE".to_string());
    }

    if !blockers.is_empty() {
        return MigrationCapability {
            support: MigrationSupport::Blocked,
            reason: blockers.join("；"),
            confidence: ConfidenceScore {
                value: asset.confidence.value,
                reasons: asset.confidence.reasons.clone(),
            },
            estimated_bytes: asset.size_bytes,
            blockers,
        };
    }

    let support = if asset.confidence.value >= 80 {
        MigrationSupport::Safe
    } else {
        MigrationSupport::Caution
    };
    MigrationCapability {
        support,
        reason: "目录明确，可迁移并创建原路径联接。".to_string(),
        confidence: ConfidenceScore {
            value: asset.confidence.value,
            reasons: asset.confidence.reasons.clone(),
        },
        estimated_bytes: asset.size_bytes,
        blockers,
    }
}

#[cfg(windows)]
fn reg_string(key: &RegKey, name: &str) -> Option<String> {
    key.get_value::<String, _>(name)
        .ok()
        .map(|v| v.trim().trim_matches('"').to_string())
        .filter(|v| !v.is_empty())
}

#[cfg(windows)]
fn reg_u32(key: &RegKey, name: &str) -> Option<u32> {
    key.get_value::<u32, _>(name).ok()
}

#[cfg(windows)]
fn infer_install_kind(
    key: &RegKey,
    install_location: Option<&str>,
    uninstall: Option<&str>,
) -> InstallKind {
    if key.get_value::<u32, _>("WindowsInstaller").unwrap_or(0) == 1 {
        return InstallKind::Msi;
    }
    let uninstall_lower = uninstall.unwrap_or_default().to_lowercase();
    if uninstall_lower.contains("msiexec") {
        return InstallKind::Msi;
    }
    let path_lower = install_location.unwrap_or_default().to_lowercase();
    if path_lower.contains("\\windowsapps\\") {
        return InstallKind::Msix;
    }
    if path_lower.contains("\\scoop\\apps\\") {
        return InstallKind::Scoop;
    }
    if install_location.is_some() {
        return InstallKind::Exe;
    }
    InstallKind::Unknown
}

fn clean_pathish(value: &str) -> Option<String> {
    let cleaned = value.trim().trim_matches('"').trim();
    if cleaned.is_empty() {
        return None;
    }
    let path = Path::new(cleaned);
    if path.exists() {
        return Some(path.display().to_string());
    }
    None
}

fn infer_icon_parent(value: &str) -> Option<String> {
    let first = value
        .split(',')
        .next()
        .unwrap_or(value)
        .trim()
        .trim_matches('"');
    let path = Path::new(first);
    if path.exists() {
        return path.parent().map(|p| p.display().to_string());
    }
    None
}

fn resolve_shortcut_target(path: &Path) -> Option<PathBuf> {
    let bytes = std::fs::read(path).ok()?;
    shortcut_target_from_bytes(&bytes).map(PathBuf::from)
}

fn shortcut_target_from_bytes(bytes: &[u8]) -> Option<String> {
    let mut candidates = Vec::new();
    candidates.extend(utf16_windows_path_candidates(bytes));
    candidates.extend(ascii_windows_path_candidates(bytes));
    candidates
        .into_iter()
        .filter_map(|candidate| normalize_shortcut_target(&candidate))
        .max_by_key(|candidate| shortcut_target_rank(candidate))
}

fn utf16_windows_path_candidates(bytes: &[u8]) -> Vec<String> {
    let mut candidates = Vec::new();
    for offset in 0..2 {
        let mut i = offset;
        while i + 5 < bytes.len() {
            let first = read_u16(bytes, i);
            let second = read_u16(bytes, i + 2);
            let third = read_u16(bytes, i + 4);
            if is_ascii_alpha_u16(first) && second == b':' as u16 && is_slash_u16(third) {
                let mut chars = Vec::new();
                let mut j = i;
                while j + 1 < bytes.len() && chars.len() < 520 {
                    let value = read_u16(bytes, j);
                    if value == 0 {
                        break;
                    }
                    let Some(ch) = char::from_u32(value as u32) else {
                        break;
                    };
                    if !is_likely_path_char(ch) {
                        break;
                    }
                    chars.push(ch);
                    j += 2;
                }
                if chars.len() > 3 {
                    candidates.push(chars.into_iter().collect());
                }
                i = j.max(i + 2);
            } else {
                i += 2;
            }
        }
    }
    candidates
}

fn ascii_windows_path_candidates(bytes: &[u8]) -> Vec<String> {
    let mut candidates = Vec::new();
    let mut i = 0;
    while i + 2 < bytes.len() {
        if bytes[i].is_ascii_alphabetic()
            && bytes[i + 1] == b':'
            && matches!(bytes[i + 2], b'\\' | b'/')
        {
            let mut j = i;
            while j < bytes.len() && j - i < 520 {
                let ch = bytes[j] as char;
                if bytes[j] == 0 || !is_likely_path_char(ch) {
                    break;
                }
                j += 1;
            }
            if j > i + 3 {
                candidates.push(String::from_utf8_lossy(&bytes[i..j]).to_string());
            }
            i = j.max(i + 1);
        } else {
            i += 1;
        }
    }
    candidates
}

fn normalize_shortcut_target(value: &str) -> Option<String> {
    let mut text = value
        .trim()
        .trim_matches('"')
        .trim_start_matches("\\\\?\\")
        .replace('/', "\\");
    if text.len() < 4 {
        return None;
    }
    let lower = text.to_lowercase();
    for ext in [".exe", ".bat", ".cmd", ".com", ".msi"] {
        if let Some(index) = lower.find(ext) {
            let end = index + ext.len();
            text.truncate(end);
            break;
        }
    }
    if is_absolute_windows_path(&text) {
        Some(text)
    } else {
        None
    }
}

fn shortcut_target_rank(path: &str) -> (u8, usize) {
    let path_obj = Path::new(path);
    let exists = u8::from(path_obj.exists());
    let executable = u8::from(is_executable_path(path_obj));
    (
        exists.saturating_mul(2).saturating_add(executable),
        path.len(),
    )
}

fn install_location_from_shortcut_target(target: &Path) -> Option<String> {
    if target.exists() && target.is_dir() {
        return Some(target.display().to_string());
    }
    if is_executable_path(target) {
        return target
            .parent()
            .filter(|parent| parent.exists())
            .map(|parent| parent.display().to_string());
    }
    None
}

fn is_executable_path(path: &Path) -> bool {
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|ext| matches!(ext.to_lowercase().as_str(), "exe" | "bat" | "cmd" | "com"))
}

fn is_absolute_windows_path(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() > 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
}

fn is_likely_path_char(ch: char) -> bool {
    !ch.is_control() && !matches!(ch, '"' | '<' | '>' | '|' | '*' | '?')
}

fn is_ascii_alpha_u16(value: u16) -> bool {
    (u16::from(b'a')..=u16::from(b'z')).contains(&value)
        || (u16::from(b'A')..=u16::from(b'Z')).contains(&value)
}

fn is_slash_u16(value: u16) -> bool {
    value == b'\\' as u16 || value == b'/' as u16
}

fn read_u16(bytes: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([bytes[offset], bytes[offset + 1]])
}

fn dir_size(path: &Path) -> Result<u64> {
    let mut total = 0u64;
    for entry in WalkDir::new(path)
        .into_iter()
        .filter_map(|entry| entry.ok())
    {
        if entry.file_type().is_file() {
            total =
                total.saturating_add(entry.metadata().map(|metadata| metadata.len()).unwrap_or(0));
        }
    }
    Ok(total)
}

fn start_menu_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(program_data) = std::env::var_os("PROGRAMDATA") {
        roots.push(PathBuf::from(program_data).join("Microsoft\\Windows\\Start Menu\\Programs"));
    }
    if let Some(data) = dirs::data_dir() {
        roots.push(data.join("Microsoft\\Windows\\Start Menu\\Programs"));
    }
    roots
}

fn scoop_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(scoop) = std::env::var_os("SCOOP") {
        roots.push(PathBuf::from(scoop).join("apps"));
    }
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join("scoop\\apps"));
    }
    roots
}

fn epic_manifest_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(root) = std::env::var_os("EPIC_MANIFEST_DIR") {
        roots.push(PathBuf::from(root));
    }
    if let Some(program_data) = std::env::var_os("PROGRAMDATA") {
        roots.push(
            PathBuf::from(program_data)
                .join("Epic")
                .join("EpicGamesLauncher")
                .join("Data")
                .join("Manifests"),
        );
    }
    dedupe_paths(roots)
}

fn xbox_game_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(root) = std::env::var_os("XBOX_GAMES_DIR") {
        roots.push(PathBuf::from(root));
    }
    if let Some(system_drive) = std::env::var_os("SystemDrive") {
        roots.push(PathBuf::from(system_drive).join("XboxGames"));
    }
    roots.push(PathBuf::from("C:\\XboxGames"));
    dedupe_paths(roots)
}

fn steam_libraries() -> Vec<PathBuf> {
    let roots = steam_roots();
    let mut libraries = Vec::new();
    for root in &roots {
        if root.join("steamapps").exists() {
            libraries.push(root.clone());
        }
        let library_file = root.join("steamapps").join("libraryfolders.vdf");
        let Ok(text) = std::fs::read_to_string(library_file) else {
            continue;
        };
        for path in parse_steam_library_paths(&text) {
            libraries.push(path);
        }
    }
    dedupe_paths(libraries)
}

fn steam_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for name in ["STEAM_DIR", "STEAM_PATH"] {
        if let Some(value) = std::env::var_os(name) {
            roots.push(PathBuf::from(value));
        }
    }
    #[cfg(windows)]
    roots.extend(steam_roots_from_registry());
    if let Some(program_files_x86) = std::env::var_os("ProgramFiles(x86)") {
        roots.push(PathBuf::from(program_files_x86).join("Steam"));
    }
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        roots.push(PathBuf::from(program_files).join("Steam"));
    }
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join(".steam").join("steam"));
        roots.push(home.join(".local").join("share").join("Steam"));
    }
    dedupe_paths(roots)
}

#[cfg(windows)]
fn steam_roots_from_registry() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    let hives = [
        RegKey::predef(HKEY_CURRENT_USER),
        RegKey::predef(HKEY_LOCAL_MACHINE),
    ];
    for hive in hives {
        let Ok(key) = hive.open_subkey("SOFTWARE\\Valve\\Steam") else {
            continue;
        };
        if let Some(path) = reg_string(&key, "SteamPath") {
            roots.push(PathBuf::from(path));
        }
        if let Some(exe) = reg_string(&key, "SteamExe") {
            if let Some(parent) = Path::new(&exe).parent() {
                roots.push(parent.to_path_buf());
            }
        }
    }
    roots
}

fn parse_steam_library_paths(text: &str) -> Vec<PathBuf> {
    parse_vdf_pairs(text)
        .into_iter()
        .filter_map(|(key, value)| {
            let is_old_format = key.chars().all(|ch| ch.is_ascii_digit());
            if key == "path" || is_old_format {
                normalize_steam_library_path(&value)
            } else {
                None
            }
        })
        .collect()
}

fn normalize_steam_library_path(value: &str) -> Option<PathBuf> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if path.is_absolute() || is_absolute_windows_path(trimmed) {
        Some(path)
    } else {
        None
    }
}

fn parse_vdf_key_values(text: &str) -> BTreeMap<String, String> {
    parse_vdf_pairs(text).into_iter().collect()
}

fn parse_vdf_pairs(text: &str) -> Vec<(String, String)> {
    let mut values = Vec::new();
    for line in text.lines() {
        let quoted = quoted_values(line);
        if quoted.len() >= 2 {
            values.push((quoted[0].clone(), quoted[1].clone()));
        }
    }
    values
}

fn quoted_values(line: &str) -> Vec<String> {
    let mut values = Vec::new();
    let mut current = String::new();
    let mut in_quote = false;
    let mut escape = false;
    for ch in line.chars() {
        if !in_quote {
            if ch == '"' {
                in_quote = true;
                current.clear();
            }
            continue;
        }
        if escape {
            current.push(match ch {
                'n' => '\n',
                't' => '\t',
                other => other,
            });
            escape = false;
            continue;
        }
        if ch == '\\' {
            escape = true;
            continue;
        }
        if ch == '"' {
            in_quote = false;
            values.push(current.clone());
            continue;
        }
        current.push(ch);
    }
    values
}

fn dedupe_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for path in paths {
        let key = path.display().to_string().replace('/', "\\").to_lowercase();
        if seen.insert(key) {
            result.push(path);
        }
    }
    result
}

fn merge_key(asset: &SoftwareAsset) -> String {
    if let Some(path) = asset.install_location.as_deref() {
        return format!("path:{}", path.to_lowercase());
    }
    format!("name:{}", asset.name.to_lowercase())
}

fn asset_id(name: &str, path: Option<&str>, evidence: Option<&str>) -> String {
    let mut hasher = DefaultHasher::new();
    name.to_lowercase().hash(&mut hasher);
    path.unwrap_or_default().to_lowercase().hash(&mut hasher);
    evidence
        .unwrap_or_default()
        .to_lowercase()
        .hash(&mut hasher);
    format!("asset-{:016x}", hasher.finish())
}

fn is_noise_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.contains("redistributable")
        || lower.contains("runtime")
        || lower.contains("update for")
        || lower.contains("security update")
        || lower.trim().is_empty()
}

fn is_protected_path(path: &Path) -> bool {
    let lower = path.display().to_string().replace('/', "\\").to_lowercase();
    let windir = std::env::var("WINDIR")
        .unwrap_or_else(|_| "C:\\Windows".to_string())
        .to_lowercase();
    lower == windir
        || lower.starts_with(&(windir + "\\"))
        || lower.ends_with("\\windowsapps")
        || lower.contains("\\windows\\")
        || lower.contains("\\system32")
        || lower.contains("\\syswow64")
        || lower.contains("\\drivers")
        || lower.contains("\\microsoft\\windows defender")
}

fn is_on_system_drive_path(path: &str) -> bool {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return false;
    }

    let system_drive = system_drive();
    if let Ok(real_path) = std::fs::canonicalize(trimmed) {
        if let Some(real_drive) = drive_prefix(&real_path.display().to_string()) {
            return real_drive == system_drive;
        }
    }

    drive_prefix(trimmed).is_some_and(|drive| drive == system_drive)
}

fn system_drive() -> String {
    std::env::var("SystemDrive")
        .ok()
        .and_then(|value| drive_prefix(&value))
        .or_else(|| {
            std::env::var("WINDIR")
                .ok()
                .and_then(|value| drive_prefix(&value))
        })
        .unwrap_or_else(|| "C:".to_string())
}

fn drive_prefix(path: &str) -> Option<String> {
    let trimmed = path.trim();
    let mut chars = trimmed.chars();
    let first = chars.next()?;
    let second = chars.next()?;
    if first.is_ascii_alphabetic() && second == ':' {
        return Some(format!("{}:", first.to_ascii_uppercase()));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_paths_are_blocked() {
        assert!(is_protected_path(Path::new("C:\\Windows\\System32")));
        assert!(!is_protected_path(Path::new("D:\\Apps\\Example")));
    }

    #[test]
    fn system_drive_detection_uses_drive_prefix_fallback() {
        let system = system_drive();
        let other = if system == "C:" { "D:" } else { "C:" };
        assert!(is_on_system_drive_path(&format!("{system}\\Apps\\Example")));
        assert!(is_on_system_drive_path(&format!(
            "{}/Apps/Example",
            system.to_lowercase()
        )));
        assert!(!is_on_system_drive_path(&format!("{other}\\Apps\\Example")));
        assert!(!is_on_system_drive_path(""));
    }

    #[test]
    fn executable_asset_with_path_is_migratable() {
        let mut asset = SoftwareAsset {
            id: "a".to_string(),
            name: "Example".to_string(),
            publisher: None,
            version: None,
            install_location: Some(std::env::current_dir().unwrap().display().to_string()),
            on_system_drive: false,
            uninstall_string: None,
            display_icon: None,
            size_bytes: 0,
            sources: vec![AssetSource::RegistryUninstall],
            install_kind: InstallKind::Exe,
            risk: RiskLevel::Medium,
            confidence: ConfidenceScore {
                value: 0,
                reasons: Vec::new(),
            },
            migration: MigrationCapability {
                support: MigrationSupport::Unknown,
                reason: String::new(),
                confidence: ConfidenceScore {
                    value: 0,
                    reasons: Vec::new(),
                },
                estimated_bytes: 0,
                blockers: Vec::new(),
            },
            registry_key: None,
        };
        finalize_asset(&mut asset);
        assert_ne!(asset.migration.support, MigrationSupport::Blocked);
    }

    #[test]
    fn shortcut_parser_finds_utf16_executable_path() {
        let target = "C:\\Program Files\\Example\\Example.exe";
        let mut bytes = b"blue-tidy-test".to_vec();
        for unit in target.encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        bytes.extend_from_slice(&[0, 0]);

        assert_eq!(shortcut_target_from_bytes(&bytes).as_deref(), Some(target));
    }

    #[cfg(windows)]
    #[test]
    fn start_menu_shortcut_with_target_gets_install_location() {
        let temp = tempfile::tempdir().unwrap();
        let app_dir = temp.path().join("Example App");
        let exe = app_dir.join("example.exe");
        let shortcut = temp.path().join("Example App.lnk");
        std::fs::create_dir_all(&app_dir).unwrap();
        std::fs::write(&exe, b"demo").unwrap();

        let mut bytes = Vec::new();
        for unit in exe.display().to_string().encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        bytes.extend_from_slice(&[0, 0]);
        std::fs::write(&shortcut, bytes).unwrap();

        let asset = shortcut_asset_from_path(&shortcut, "Example App").unwrap();
        let expected = app_dir.display().to_string();
        assert_eq!(asset.install_location.as_deref(), Some(expected.as_str()));
        assert!(asset.sources.contains(&AssetSource::StartMenuShortcut));
        assert_ne!(asset.migration.support, MigrationSupport::Blocked);
    }

    #[test]
    fn steam_manifest_becomes_migratable_asset() {
        let temp = tempfile::tempdir().unwrap();
        let library = temp.path().join("SteamLibrary");
        let steamapps = library.join("steamapps");
        let game_dir = steamapps.join("common").join("Big Game");
        let manifest = steamapps.join("appmanifest_123.acf");
        std::fs::create_dir_all(&game_dir).unwrap();
        std::fs::write(game_dir.join("game.exe"), b"demo").unwrap();
        std::fs::write(
            &manifest,
            r#"
"AppState"
{
    "appid" "123"
    "name" "Big Game"
    "installdir" "Big Game"
    "SizeOnDisk" "4096"
}
"#,
        )
        .unwrap();

        let asset = steam_asset_from_manifest(&library, &manifest).unwrap();
        assert_eq!(asset.name, "Big Game");
        assert_eq!(asset.publisher.as_deref(), Some("Steam"));
        assert_eq!(asset.size_bytes, 4096);
        assert!(asset.sources.contains(&AssetSource::Steam));
        assert_ne!(asset.migration.support, MigrationSupport::Blocked);
    }

    #[test]
    fn steam_library_parser_keeps_multiple_paths() {
        let text = r#"
"libraryfolders"
{
    "0"
    {
        "path" "C:\\Program Files (x86)\\Steam"
    }
    "1"
    {
        "path" "D:\\SteamLibrary"
    }
}
"#;
        let paths = parse_steam_library_paths(text);
        assert_eq!(paths.len(), 2);
        assert!(paths
            .iter()
            .any(|path| path.display().to_string().contains("D:\\SteamLibrary")));
    }

    #[test]
    fn winget_parser_creates_rows_after_separator() {
        let text = r#"
Name                           Id                         Version
---------------------------------------------------------------
Visual Studio Code             Microsoft.VisualStudioCode  1.99.0
Fancy Tool                     Example.FancyTool          2.0
"#;
        let rows = parse_winget_list(text);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].name, "Visual Studio Code");
        assert_eq!(rows[0].id, "Microsoft.VisualStudioCode");
    }

    #[test]
    fn epic_manifest_becomes_migratable_asset() {
        let temp = tempfile::tempdir().unwrap();
        let game = temp.path().join("Epic Game");
        let manifest = temp.path().join("game.item");
        std::fs::create_dir_all(&game).unwrap();
        std::fs::write(game.join("game.exe"), b"demo").unwrap();
        std::fs::write(
            &manifest,
            format!(
                r#"{{
  "DisplayName": "Epic Game",
  "AppName": "epic-game",
  "InstallLocation": "{}",
  "InstallSize": 2048,
  "AppVersionString": "1.0"
}}"#,
                game.display().to_string().replace('\\', "\\\\")
            ),
        )
        .unwrap();

        let asset = epic_asset_from_manifest(&manifest).unwrap();
        assert_eq!(asset.name, "Epic Game");
        assert!(asset.sources.contains(&AssetSource::Epic));
        assert_ne!(asset.migration.support, MigrationSupport::Blocked);
    }

    #[test]
    fn appx_json_becomes_store_asset() {
        let text = r#"[{
  "Name": "Example.StoreApp",
  "PackageFullName": "Example.StoreApp_1.0.0.0_x64__abc",
  "Publisher": "CN=Example",
  "Version": "1.0.0.0",
  "InstallLocation": "C:\\Program Files\\WindowsApps\\Example.StoreApp"
}]"#;
        let packages = parse_appx_packages(text);
        assert_eq!(packages.len(), 1);
        let asset = msix_asset_from_package(packages.into_iter().next().unwrap()).unwrap();
        assert_eq!(asset.install_kind, InstallKind::Msix);
        assert!(asset.sources.contains(&AssetSource::MicrosoftStore));
        assert_eq!(asset.migration.support, MigrationSupport::Blocked);
    }

    #[test]
    fn scan_assets_smoke_returns_consistent_stats() {
        let result = scan_assets().unwrap();
        assert_eq!(result.stats.total, result.assets.len());
        assert!(
            result.stats.migratable + result.stats.cautious + result.stats.blocked
                <= result.stats.total
        );
    }
}
