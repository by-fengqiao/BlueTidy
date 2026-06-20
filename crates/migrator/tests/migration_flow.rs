use std::fs;
use std::path::Path;

use bluetidy_asset_model::{
    AssetSource, ConfidenceScore, InstallKind, MigrationCapability, MigrationSupport, RiskLevel,
    SoftwareAsset, TransactionStatus,
};

#[test]
fn migration_plan_execute_and_rollback_flow() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let source = temp.path().join("source-app");
    let target_root = temp.path().join("moved");
    fs::create_dir_all(&data).unwrap();
    fs::create_dir_all(&source).unwrap();
    fs::create_dir_all(&target_root).unwrap();
    fs::write(source.join("app.exe"), b"demo").unwrap();

    let old_data_dir = std::env::var_os("BLUETIDY_DATA_DIR");
    std::env::set_var("BLUETIDY_DATA_DIR", &data);

    let result = std::panic::catch_unwind(|| {
        let asset = test_asset(&source);
        let plan = bluetidy_migrator::build_migration_plan(&asset, &target_root).unwrap();
        assert!(plan.blockers.is_empty());

        let tx = bluetidy_migrator::execute_migration(plan).unwrap();
        assert_eq!(tx.status, TransactionStatus::Committed);
        assert!(Path::new(&tx.target_path).join("app.exe").exists());
        assert!(source.exists());
        assert_reparse_or_symlink(&source);

        let rollback = bluetidy_migrator::rollback_transaction(&tx.id).unwrap();
        assert!(rollback.restored);
        assert_eq!(rollback.transaction.status, TransactionStatus::RolledBack);
        assert!(source.join("app.exe").exists());
        assert!(!Path::new(&tx.target_path).exists());
    });

    if let Some(value) = old_data_dir {
        std::env::set_var("BLUETIDY_DATA_DIR", value);
    } else {
        std::env::remove_var("BLUETIDY_DATA_DIR");
    }
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

fn test_asset(source: &Path) -> SoftwareAsset {
    SoftwareAsset {
        id: "integration-asset".to_string(),
        name: "Integration Tool".to_string(),
        publisher: Some("BlueTidy Tests".to_string()),
        version: Some("1.0".to_string()),
        install_location: Some(source.display().to_string()),
        on_system_drive: false,
        uninstall_string: None,
        display_icon: None,
        size_bytes: 4,
        sources: vec![AssetSource::Heuristic],
        install_kind: InstallKind::Exe,
        risk: RiskLevel::Low,
        confidence: ConfidenceScore {
            value: 95,
            reasons: vec!["integration".to_string()],
        },
        migration: MigrationCapability {
            support: MigrationSupport::Safe,
            reason: "integration".to_string(),
            confidence: ConfidenceScore {
                value: 95,
                reasons: vec!["integration".to_string()],
            },
            estimated_bytes: 4,
            blockers: Vec::new(),
        },
        registry_key: None,
    }
}

#[cfg(windows)]
fn assert_reparse_or_symlink(path: &Path) {
    use std::os::windows::fs::MetadataExt;

    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let metadata = fs::symlink_metadata(path).unwrap();
    assert_ne!(metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT, 0);
}

#[cfg(not(windows))]
fn assert_reparse_or_symlink(path: &Path) {
    let metadata = fs::symlink_metadata(path).unwrap();
    assert!(metadata.file_type().is_symlink());
}
