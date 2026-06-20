use std::fs;

use anyhow::Result;
use bluetidy_asset_model::{
    AssetSource, ConfidenceScore, InstallKind, MigrationCapability, MigrationSupport, RiskLevel,
    SoftwareAsset,
};

fn main() -> Result<()> {
    let scan = bluetidy_collector::scan_assets()?;
    println!(
        "scan ok: total={} migratable={} cautious={} blocked={} duration_ms={}",
        scan.stats.total,
        scan.stats.migratable,
        scan.stats.cautious,
        scan.stats.blocked,
        scan.stats.duration_ms
    );

    let temp = tempfile::tempdir()?;
    let data = temp.path().join("data");
    let source = temp.path().join("source-app");
    let target = temp.path().join("moved");
    fs::create_dir_all(&data)?;
    fs::create_dir_all(&source)?;
    fs::create_dir_all(&target)?;
    fs::write(source.join("app.exe"), b"demo")?;
    std::env::set_var("BLUETIDY_DATA_DIR", &data);

    let asset = SoftwareAsset {
        id: "smoke-asset".to_string(),
        name: "Smoke App".to_string(),
        publisher: Some("BlueTidy".to_string()),
        version: Some("0.1".to_string()),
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
            reasons: vec!["smoke".to_string()],
        },
        migration: MigrationCapability {
            support: MigrationSupport::Safe,
            reason: "smoke".to_string(),
            confidence: ConfidenceScore {
                value: 95,
                reasons: vec!["smoke".to_string()],
            },
            estimated_bytes: 4,
            blockers: Vec::new(),
        },
        registry_key: None,
    };
    let plan = bluetidy_migrator::build_migration_plan(&asset, &target)?;
    if !plan.blockers.is_empty() {
        anyhow::bail!("unexpected blockers: {}", plan.blockers.join("; "));
    }
    let tx = bluetidy_migrator::execute_migration(plan)?;
    let rollback = bluetidy_migrator::rollback_transaction(&tx.id)?;
    println!(
        "migration ok: tx={} status={:?} restored={}",
        tx.id, rollback.transaction.status, rollback.restored
    );
    std::env::remove_var("BLUETIDY_DATA_DIR");
    Ok(())
}
