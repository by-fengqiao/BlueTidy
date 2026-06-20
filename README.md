# BlueTidy

Languages: [简体中文](#简体中文) | [English](#english) | [日本語](#日本語) | [한국어](#한국어)

![BlueTidy dashboard](output/playwright/bluetidy-handdrawn-dashboard.png)

## 简体中文

BlueTidy 是一款面向 Windows 的软件搬家与清理工具。它会扫描本机软件资产，优先找出 C 盘上可迁移的软件，生成可解释的迁移计划，并用原路径目录联接保持软件兼容；同时也能分析软件目录内的缓存、日志和临时目录，辅助安全瘦身。

当前仓库配置版本：`0.1.0`。许可证：MIT，见 [LICENSE.md](LICENSE.md)。

### 主要功能

- 首页概览：展示已识别体积、C 盘可迁出空间、待瘦身资产、受限资产和可回滚事务。
- 软件资产库：从注册表、开始菜单、winget、Scoop、Steam、Epic、Xbox、Microsoft Store / MSIX 等来源识别软件。
- C 盘优先治理：标记位于系统盘的软件，按预计体积和迁移能力排序。
- 迁移计划：在真实操作前检查源目录、目标目录、剩余空间、权限需求、运行中进程和安全边界。
- 真实迁移：移动支持的 MSI / EXE 软件目录，并在原路径创建目录联接以保持兼容。
- 事务回滚：记录迁移事务，可将已提交事务恢复到原安装目录。
- 软件瘦身：只分析软件安装目录内的 `cache`、`logs`、`temp` 等可识别目录。
- 批量队列：支持多选资产，先预检，再串行执行迁移或瘦身。
- TidyPilot：可使用本地规则，也可接入 OpenAI 兼容接口解释风险和下一步。
- 多语言界面：当前支持简体中文和 English 设置。

### 界面预览

![Dashboard](output/playwright/bluetidy-handdrawn-dashboard.png)

![Assets](output/playwright/bluetidy-handdrawn-assets.png)

![Migration](output/playwright/bluetidy-handdrawn-migration.png)

![Batch queue](output/playwright/bluetidy-handdrawn-batch.png)

### 安全边界

- 没有可信安装目录的软件不会执行真实迁移。
- Windows、System32、SysWOW64、Drivers、WindowsApps 等系统路径会被阻断。
- 目标目录必须存在，且不能位于源安装目录内部。
- 目标目录已存在或目标卷空间不足时会阻断迁移。
- 迁移和清理使用单操作锁，避免并发文件写入互相踩踏。
- 事务日志使用 JSONL 保存，并支持按大小轮转与保留归档。
- 清理只删除候选目录内容，不卸载软件，不扫描或删除任意用户文件。
- 清理遇到目录联接或符号链接会跳过，避免误删边界外数据。

### 项目结构

```text
.
├─ apps/desktop                 # Tauri 2 + React 桌面应用
│  ├─ src                       # 前端 UI、状态、API 封装
│  └─ src-tauri                 # Tauri 命令、配置、打包入口
├─ crates/asset-model           # 共享数据结构
├─ crates/collector             # Windows 软件资产采集与风险评估
├─ crates/migrator              # 迁移、联接、清理、事务与回滚
├─ crates/advisor               # 本地规则与 OpenAI 兼容顾问
└─ crates/smoke                 # 冒烟验证入口
```

### 开发

```powershell
pnpm install
pnpm dev
pnpm tauri dev
cargo test --workspace
pnpm tauri build
```

打包产物通常位于：

```text
target/release/bundle/nsis/
target/release/bundle/msi/
```

---

## English

BlueTidy is a Windows desktop utility for software moving, disk relief, and safe cleanup. It scans local software assets, highlights movable applications on the system drive, builds explainable migration plans, moves supported MSI / EXE applications, keeps compatibility with directory junctions, and records rollback transactions.

Repository-configured version: `0.1.0`. License: MIT, see [LICENSE.md](LICENSE.md).

### Features

- Dashboard for system-drive relief, cleanup readiness, blocked assets, and rollback status.
- Asset discovery from Registry uninstall entries, Start Menu shortcuts, winget, Scoop, Steam, Epic, Xbox, and Microsoft Store / MSIX sources.
- C-drive-first workflow with estimated movable size.
- Preflight migration plans with source, target, free-space, permission, process, and safety-boundary checks.
- Real migration with original-path junctions.
- Transaction history and rollback.
- Install-directory-only cleanup for cache, log, and temporary folders.
- Batch queue with preflight before serial execution.
- TidyPilot advisor with local rules or an OpenAI-compatible endpoint.
- UI locale setting for Simplified Chinese and English.

### Screenshots

![Dashboard](output/playwright/bluetidy-handdrawn-dashboard.png)

![Assets](output/playwright/bluetidy-handdrawn-assets.png)

![Migration](output/playwright/bluetidy-handdrawn-migration.png)

![Batch queue](output/playwright/bluetidy-handdrawn-batch.png)

### Safety Model

- Assets without a trusted install directory are not moved.
- Windows, System32, SysWOW64, Drivers, WindowsApps, and similar protected paths are blocked.
- The target root must exist and must not be inside the source directory.
- Existing target directories and insufficient target-volume space block migration.
- File-changing operations use a single operation lock.
- Transaction history is stored as JSONL with log rotation and archive pruning.
- Cleanup only removes contents of detected candidate folders inside the install directory.
- Reparse points and symlinks are skipped during cleanup.

### Development

```powershell
pnpm install
pnpm dev
pnpm tauri dev
cargo test --workspace
pnpm tauri build
```

---

## 日本語

BlueTidy は Windows 向けのソフトウェア移動・容量整理ツールです。ローカルのソフトウェア資産をスキャンし、システムドライブ上で移動可能なアプリを優先表示します。移動前に説明可能な計画を作成し、対応する MSI / EXE アプリを移動し、元のパスにはディレクトリジャンクションを作成して互換性を保ちます。移動履歴はトランザクションとして保存され、必要に応じてロールバックできます。

リポジトリ設定上のバージョン：`0.1.0`。ライセンス：MIT。詳細は [LICENSE.md](LICENSE.md) を参照してください。

### 機能

- ダッシュボードで C ドライブの解放候補、クリーンアップ候補、制限された資産、ロールバック可能な履歴を確認。
- Registry、Start Menu、winget、Scoop、Steam、Epic、Xbox、Microsoft Store / MSIX などから資産を検出。
- 移動前にソース、ターゲット、空き容量、権限、実行中プロセス、安全境界を確認。
- ディレクトリ移動と元パスのジャンクション作成。
- トランザクション履歴とロールバック。
- インストールディレクトリ内のキャッシュ、ログ、一時フォルダのみを対象にしたクリーンアップ。
- 複数資産のバッチキュー。
- ローカルルールまたは OpenAI 互換 API を使う TidyPilot アドバイザー。

### 安全方針

- 信頼できるインストールディレクトリがない資産は移動しません。
- システム関連パスはブロックされます。
- ターゲットは存在する必要があり、ソースディレクトリの内部には置けません。
- クリーンアップでは検出された候補フォルダの中身だけを削除します。
- ジャンクションやシンボリックリンクは削除対象から除外します。

---

## 한국어

BlueTidy는 Windows용 소프트웨어 이동 및 정리 도구입니다. 로컬 소프트웨어 자산을 스캔하고, 시스템 드라이브에서 옮길 수 있는 앱을 우선적으로 보여 주며, 실행 전에 설명 가능한 마이그레이션 계획을 만듭니다. 지원되는 MSI / EXE 앱은 대상 위치로 이동하고 원래 경로에는 디렉터리 정션을 만들어 호환성을 유지합니다. 작업 기록은 트랜잭션으로 저장되어 필요할 때 롤백할 수 있습니다.

저장소 설정 기준 버전: `0.1.0`. 라이선스: MIT, [LICENSE.md](LICENSE.md)를 참고하세요.

### 기능

- 대시보드에서 C 드라이브 이동 후보, 정리 후보, 제한된 자산, 롤백 가능한 작업을 확인.
- Registry, Start Menu, winget, Scoop, Steam, Epic, Xbox, Microsoft Store / MSIX 소스에서 자산 탐지.
- 소스, 대상, 남은 공간, 권한, 실행 중 프로세스, 보호 경계를 사전 점검.
- 디렉터리 이동과 원래 경로 정션 생성.
- 트랜잭션 기록과 롤백.
- 설치 디렉터리 안의 캐시, 로그, 임시 폴더만 대상으로 하는 정리.
- 여러 자산을 위한 배치 큐.
- 로컬 규칙 또는 OpenAI 호환 API를 사용하는 TidyPilot 어드바이저.

### 안전 모델

- 신뢰할 수 있는 설치 디렉터리가 없는 자산은 이동하지 않습니다.
- Windows, System32, SysWOW64, Drivers, WindowsApps 같은 보호 경로는 차단됩니다.
- 대상 루트는 존재해야 하며 소스 디렉터리 내부일 수 없습니다.
- 정리는 감지된 후보 폴더 내부 내용만 삭제합니다.
- 정션과 심볼릭 링크는 정리 대상에서 제외됩니다.
