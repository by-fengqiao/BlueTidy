import type {
  AdvisorReply,
  AdvisorPromptId,
  AssetDetail,
  CleanupCandidate,
  CleanupPlan,
  CleanupResult,
  MigrationPlan,
  MigrationTransaction,
  ScanResult,
  SoftwareAsset,
} from './types';

const mockAssets: SoftwareAsset[] = [
  {
    id: 'asset-devtool',
    name: 'JetBrains Toolbox',
    publisher: 'JetBrains',
    version: '2.7.0',
    install_location: 'C:\\Program Files\\JetBrains Toolbox',
    on_system_drive: true,
    uninstall_string: 'C:\\Program Files\\JetBrains Toolbox\\Uninstall.exe',
    display_icon: 'C:\\Program Files\\JetBrains Toolbox\\bin\\jetbrains-toolbox.exe',
    size_bytes: 2147483648,
    sources: ['registry_uninstall', 'winget'],
    install_kind: 'exe',
    risk: 'medium',
    confidence: {
      value: 86,
      reasons: ['注册表卸载项', '安装目录存在', '支持 MSI/EXE'],
    },
    migration: {
      support: 'safe',
      reason: '目录明确，可迁移并创建原路径联接。',
      confidence: { value: 86, reasons: ['安装目录明确'] },
      estimated_bytes: 2147483648,
      blockers: [],
    },
    registry_key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\JetBrains Toolbox',
  },
  {
    id: 'asset-game',
    name: 'Large Creative Suite',
    publisher: 'Example Studio',
    version: '2026.1',
    install_location: 'D:\\Apps\\Large Creative Suite',
    on_system_drive: false,
    uninstall_string: 'D:\\Apps\\Large Creative Suite\\unins000.exe',
    display_icon: 'D:\\Apps\\Large Creative Suite\\Creative.exe',
    size_bytes: 41875931136,
    sources: ['registry_uninstall'],
    install_kind: 'exe',
    risk: 'low',
    confidence: {
      value: 92,
      reasons: ['注册表卸载项', '安装目录存在', '支持 MSI/EXE'],
    },
    migration: {
      support: 'safe',
      reason: '目录位于独立应用盘，适合迁移验证。',
      confidence: { value: 92, reasons: ['低耦合目录'] },
      estimated_bytes: 41875931136,
      blockers: [],
    },
    registry_key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\CreativeSuite',
  },
  {
    id: 'asset-runtime',
    name: 'Microsoft Visual C++ Runtime',
    publisher: 'Microsoft Corporation',
    version: '14.42',
    install_location: null,
    on_system_drive: false,
    uninstall_string: 'MsiExec.exe /I{00000000-0000-0000-0000-000000000000}',
    display_icon: 'C:\\Windows\\System32\\msiexec.exe',
    size_bytes: 0,
    sources: ['registry_uninstall'],
    install_kind: 'msi',
    risk: 'blocked',
    confidence: { value: 60, reasons: ['注册表卸载项'] },
    migration: {
      support: 'blocked',
      reason: '缺少安装目录，无法建立迁移计划。',
      confidence: { value: 40, reasons: ['install_location 为空'] },
      estimated_bytes: 0,
      blockers: ['缺少安装目录'],
    },
    registry_key: 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\VC',
  },
  {
    id: 'asset-scoop',
    name: 'ffmpeg',
    publisher: 'Scoop',
    version: null,
    install_location: 'C:\\Users\\demo\\scoop\\apps\\ffmpeg\\current',
    on_system_drive: true,
    uninstall_string: 'scoop uninstall ffmpeg',
    display_icon: 'C:\\Users\\demo\\scoop\\apps\\ffmpeg\\current\\bin\\ffmpeg.exe',
    size_bytes: 628097024,
    sources: ['scoop'],
    install_kind: 'scoop',
    risk: 'blocked',
    confidence: { value: 70, reasons: ['来自 Scoop apps 目录'] },
    migration: {
      support: 'blocked',
      reason: 'Scoop 管理，暂不搬迁。',
      confidence: { value: 80, reasons: ['优先用 Scoop 迁移/重装'] },
      estimated_bytes: 628097024,
      blockers: ['Scoop Provider 暂不支持真实迁移'],
    },
    registry_key: null,
  },
  {
    id: 'asset-steam-game',
    name: 'Cyber Atlas',
    publisher: 'Steam',
    version: null,
    install_location: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Cyber Atlas',
    on_system_drive: true,
    uninstall_string: 'steam://uninstall/100200',
    display_icon: 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Cyber Atlas\\CyberAtlas.exe',
    size_bytes: 19_327_352_832,
    sources: ['steam'],
    install_kind: 'exe',
    risk: 'low',
    confidence: {
      value: 90,
      reasons: ['Steam 应用清单', '安装目录存在', '安装类型属于 MVP 支持范围'],
    },
    migration: {
      support: 'safe',
      reason: 'Steam 游戏目录明确，可通过目录迁移 + 原路径联接释放 C 盘空间。',
      confidence: { value: 90, reasons: ['Steam library manifest'] },
      estimated_bytes: 19_327_352_832,
      blockers: [],
    },
    registry_key: null,
  },
  {
    id: 'asset-epic-game',
    name: 'Neon Runner',
    publisher: 'Epic Games',
    version: '1.2.0',
    install_location: 'D:\\Epic Games\\NeonRunner',
    on_system_drive: false,
    uninstall_string: 'com.epicgames.launcher://apps/neon-runner?action=uninstall',
    display_icon: 'D:\\Epic Games\\NeonRunner\\NeonRunner.exe',
    size_bytes: 12_884_901_888,
    sources: ['epic'],
    install_kind: 'exe',
    risk: 'low',
    confidence: {
      value: 90,
      reasons: ['Epic 安装清单', '安装目录存在', '安装类型属于 MVP 支持范围'],
    },
    migration: {
      support: 'safe',
      reason: 'Epic 游戏目录明确，可通过目录迁移和原路径联接保持启动器兼容。',
      confidence: { value: 90, reasons: ['Epic manifest'] },
      estimated_bytes: 12_884_901_888,
      blockers: [],
    },
    registry_key: null,
  },
  {
    id: 'asset-store-app',
    name: 'Microsoft Clipchamp',
    publisher: 'Microsoft Store',
    version: '4.2.1',
    install_location: 'C:\\Program Files\\WindowsApps\\Clipchamp.Clipchamp_4.2.1_x64__yxz26nhyzhsrt',
    on_system_drive: true,
    uninstall_string: 'Get-AppxPackage Clipchamp.Clipchamp | Remove-AppxPackage',
    display_icon: null,
    size_bytes: 0,
    sources: ['microsoft_store'],
    install_kind: 'msix',
    risk: 'blocked',
    confidence: {
      value: 80,
      reasons: ['MSIX/Store 包', '安装目录存在'],
    },
    migration: {
      support: 'blocked',
      reason: 'MSIX/Store 包由 Windows 管理，暂不提供真实迁移。',
      confidence: { value: 80, reasons: ['WindowsApps managed package'] },
      estimated_bytes: 0,
      blockers: ['仅支持 MSI/EXE'],
    },
    registry_key: null,
  },
  {
    id: 'asset-xbox-game',
    name: 'Forza Horizon Demo',
    publisher: 'Xbox',
    version: null,
    install_location: 'C:\\XboxGames\\Forza Horizon Demo\\Content',
    on_system_drive: true,
    uninstall_string: null,
    display_icon: null,
    size_bytes: 67_194_767_360,
    sources: ['xbox'],
    install_kind: 'msix',
    risk: 'blocked',
    confidence: {
      value: 75,
      reasons: ['Xbox/Game Pass 目录'],
    },
    migration: {
      support: 'blocked',
      reason: 'Xbox/Game Pass 管理目录暂不直接迁移。',
      confidence: { value: 75, reasons: ['Xbox managed directory'] },
      estimated_bytes: 67_194_767_360,
      blockers: ['平台托管目录暂不支持真实迁移'],
    },
    registry_key: null,
  },
  {
    id: 'asset-winget-only',
    name: 'Winget Only Tool',
    publisher: 'Winget',
    version: '3.1.0',
    install_location: null,
    on_system_drive: false,
    uninstall_string: 'winget uninstall Example.WingetOnlyTool',
    display_icon: null,
    size_bytes: 0,
    sources: ['winget'],
    install_kind: 'winget',
    risk: 'blocked',
    confidence: {
      value: 45,
      reasons: ['Winget 清单'],
    },
    migration: {
      support: 'blocked',
      reason: 'Winget 独立发现但缺少安装目录，暂不提供迁移。',
      confidence: { value: 45, reasons: ['winget list'] },
      estimated_bytes: 0,
      blockers: ['缺少安装目录', '仅支持 MSI/EXE'],
    },
    registry_key: null,
  },
];

export const mockScanResult: ScanResult = {
  scanned_at: new Date().toISOString(),
  assets: mockAssets,
  stats: {
    total: mockAssets.length,
    migratable: mockAssets.filter((asset) => asset.migration.support === 'safe').length,
    cautious: mockAssets.filter((asset) => asset.migration.support === 'caution').length,
    blocked: mockAssets.filter((asset) => asset.migration.support === 'blocked').length,
    duration_ms: 742,
  },
};

export function mockDetail(assetId: string): AssetDetail {
  const asset = mockAssets.find((item) => item.id === assetId) ?? mockAssets[0];
  return {
    asset,
    cache_dirs: asset.install_location ? [`${asset.install_location}\\Cache`, `${asset.install_location}\\Logs`] : [],
    startup_entries: [],
    registry_evidence: asset.registry_key ? [`Uninstall registry key: ${asset.registry_key}`] : [],
    notes: [asset.migration.reason],
  };
}

export function mockPlan(assetId: string, targetRoot: string): MigrationPlan {
  const asset = mockAssets.find((item) => item.id === assetId) ?? mockAssets[0];
  const target = `${targetRoot || 'D:\\BlueTidy-Moved'}\\${asset.name.replace(/[<>:"/\\|?*]/g, '_')}`;
  const blockers = asset.migration.blockers;
  return {
    id: 'plan-preview',
    asset_id: asset.id,
    asset_name: asset.name,
    source_path: asset.install_location ?? '',
    target_path: target,
    support: asset.migration.support,
    risk: asset.risk,
    estimated_bytes: asset.size_bytes,
    warnings: ['浏览器预览模式不会移动文件。'],
    blockers,
    requires_admin: Boolean(asset.install_location?.includes('Program Files')),
    created_at: new Date().toISOString(),
  };
}

export function mockTransaction(plan: MigrationPlan): MigrationTransaction {
  return {
    id: `tx-${Date.now()}`,
    plan_id: plan.id,
    asset_id: plan.asset_id,
    asset_name: plan.asset_name,
    source_path: plan.source_path,
    target_path: plan.target_path,
    junction_path: plan.source_path,
    status: 'committed',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    log: ['preview transaction'],
  };
}

export function mockCleanupPlan(assetId: string): CleanupPlan {
  const asset = mockAssets.find((item) => item.id === assetId) ?? mockAssets[0];
  const blockers = asset.install_location ? [] : ['缺少安装目录，无法定位软件缓存。'];
  const base = asset.install_location ?? 'C:\\BlueTidy\\Unknown';
  const candidates: CleanupCandidate[] = blockers.length > 0 ? [] : [
    {
      id: `${asset.id}-cache`,
      asset_id: asset.id,
      asset_name: asset.name,
      kind: 'cache',
      label: '缓存目录',
      path: `${base}\\Cache`,
      estimated_bytes: 324_534_272,
      confidence: { value: 82, reasons: ['目录名命中软件安装目录内的缓存规则。'] },
      warnings: ['浏览器预览模式不会删除文件。'],
    },
    {
      id: `${asset.id}-logs`,
      asset_id: asset.id,
      asset_name: asset.name,
      kind: 'log',
      label: '日志目录',
      path: `${base}\\Logs`,
      estimated_bytes: 58_720_256,
      confidence: { value: 78, reasons: ['目录名命中软件安装目录内的日志规则。'] },
      warnings: ['只清理目录内容，不删除软件本体。'],
    },
  ];
  return {
    asset_id: asset.id,
    asset_name: asset.name,
    candidates,
    total_bytes: candidates.reduce((sum, item) => sum + item.estimated_bytes, 0),
    blockers,
    created_at: new Date().toISOString(),
  };
}

export function mockCleanupResult(assetId: string, candidateIds: string[]): CleanupResult {
  const plan = mockCleanupPlan(assetId);
  const selected = plan.candidates.filter((item) => candidateIds.includes(item.id));
  return {
    asset_id: plan.asset_id,
    asset_name: plan.asset_name,
    removed_bytes: selected.reduce((sum, item) => sum + item.estimated_bytes, 0),
    items: selected.map((candidate) => ({
      candidate,
      removed: true,
      message: '预览模式已模拟清理。',
    })),
    completed_at: new Date().toISOString(),
  };
}

export function mockAdvisor(asset: SoftwareAsset, promptId: AdvisorPromptId | null | undefined, question = ''): AdvisorReply {
  const promptName = {
    quick_assess: '快速判断',
    c_drive_migration: 'C 盘迁移',
    cleanup_slimming: '瘦身清理',
    risk_review: '风险复核',
    rollback_explain: '回滚说明',
  }[promptId ?? 'quick_assess'];
  const cDrive = asset.on_system_drive;
  const summary = promptId === 'c_drive_migration'
    ? (cDrive ? `${asset.name} 在 C 盘。${asset.migration.reason}` : `${asset.name} 不在 C 盘。`)
    : promptId === 'cleanup_slimming'
      ? `${asset.name} 可先分析缓存、日志和临时目录。`
      : promptId === 'rollback_explain'
        ? '在事务中心回滚已提交事务。'
        : question.trim()
          ? asset.migration.reason
          : asset.migration.reason;
  return {
    mode: 'local',
    title: `TidyPilot 本地建议`,
    summary,
    bullets: [
      `问题：${promptName}`,
      `${asset.install_kind} · ${asset.confidence.value}%`,
      asset.install_location ? '目录已识别' : '无可信目录',
    ],
    risk: asset.risk,
    suggested_action: asset.migration.support === 'safe' ? '选目标，生成计划。' : '暂不迁移。',
  };
}
